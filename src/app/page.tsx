"use client";

import { useSession, signIn, signOut } from "next-auth/react";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Image from "next/image";
import {
  VideoItem,
  VideoDraftChanges,
  AutoScheduleConfig,
  BulkMetadataConfig,
  PrivacyStatus,
  isoToLocalDatetime,
  localDatetimeToIso,
  getDefaultStartLocalDatetime,
  getEffectiveVideo,
  sortVideosForSchedule,
  generateScheduleDates,
  detectScheduleConflicts,
  applyBulkMetadataToSelection,
  exportVideosToCsv,
  parseCsvScheduleImport,
} from "@/lib/scheduler";
import { DEMO_CHANNELS, INITIAL_DEMO_VIDEOS } from "@/lib/demo-data";
import {
  ThumbnailThemeId,
  ThumbnailDesignConfig,
  THUMBNAIL_THEMES,
  renderThumbnailToDataUrl,
  renderDharmaSplitOverlayPngDataUrl,
  captureVideoFrameToDataUrl,
  extractShortDharmaHookLines,
  VideoTextFontId,
  VideoTextAlign,
  VideoTextOverlayLine,
  VideoTextOverlayConfig,
  VIDEO_TEXT_FONTS,
  createDefaultVideoTextOverlayConfig,
  renderVideoTextOverlayPngDataUrl,
  compositePreviewImageDataUrl,
} from "@/lib/thumbnail-canvas";
import GrowthStudioPanel, {
  type GrowthStudioChannelOption,
} from "@/components/GrowthStudioPanel";
import type {
  ChannelNicheId,
  SeoRewritePackage,
} from "@/lib/youtube-growth-engine";

type ChannelInfo = {
  id: string;
  title: string;
  customUrl?: string;
  thumbnailUrl?: string;
  uploadsPlaylistId?: string;
  subscriberCount?: number;
  videoCount?: number;
  viewCount?: number;
};

type LocalClipItem = {
  id: string;
  filename: string;
  title: string;
  description: string;
  tags: string[];
  source: "downloads" | "clipper" | "clipper_root";
  sizeBytes: number;
  sizeFormatted: string;
  createdAt: string;
  streamUrl: string;
  thumbnailUrl?: string;
  previewCompositeUrl?: string;
  useCustomThumbnail?: boolean;
  pendingTextOverlay?: VideoTextOverlayConfig | null;
  pendingStage2Mask?: boolean;
  isTempExport?: boolean;
  publishAt?: string;
  privacyStatus?: PrivacyStatus;
  madeForKids?: boolean;
};

type PipelineStage = 1 | 2 | 3 | 4 | 5;
type PostMode = "draft" | "public" | "unlisted" | "schedule";

type FilterTab =
  | "all"
  | "unscheduled"
  | "scheduled"
  | "modified"
  | "shorts"
  | "longform"
  | "unlisted"
  | "public";

type ViewMode = "grid" | "table" | "calendar";
type Lang = "km" | "en";

type ToastMessage = {
  id: number;
  type: "success" | "error" | "info";
  text: string;
};

type StudioUploadHistoryItem = {
  title: string;
  normalizedTitle: string;
  filename: string;
  baseKey: string;
  uploadedAt: string;
  youtubeVideoId: string | null;
};

type StudioBrandChannelItem = {
  channelId: string;
  channelName: string;
  channelAvatarUrl: string | null;
  lastSeenAt?: string;
};

type StudioProxyPoolItem = {
  id: string;
  proxyUrl: string;
  displayUrl: string;
  rotateUrl: string | null;
  lastTestedIp: string | null;
  lastTestedAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  healthy: boolean | null;
  assignedProfileId: string | null;
  assignedProfileLabel: string | null;
};

type StudioChromeProfileItem = {
  id: string;
  label: string;
  port: number;
  profileDir: string;
  proxyServer?: string | null;
  proxyDisplayServer?: string | null;
  proxyRotateUrl?: string | null;
  channelId: string | null;
  channelName: string | null;
  channelAvatarUrl: string | null;
  brandChannels?: StudioBrandChannelItem[];
  lastUploadIp?: string | null;
  lastUploadedAt?: string | null;
  recentScheduledTimes?: string[];
  uploadHistory?: StudioUploadHistoryItem[];
  browserRunning: boolean;
};

type StudioSafetyGuardsState = {
  currentPublicIp: string | null;
  activeProxyServer: string | null;
  ipConflictProfileLabel: string | null;
  ipGuardWarning: string | null;
  cooldownActive: boolean;
  cooldownRemainingSeconds: number;
  cooldownOtherProfileLabel: string | null;
  cooldownWarning: string | null;
  otherScheduledTimes: string[];
};

type StudioBrowserStatusState = {
  profileId: string;
  profileLabel: string;
  cdpPort: number;
  browserRunning: boolean;
  loggedIn: boolean;
  needsLogin: boolean;
  readyForSilentPost?: boolean;
  channelId: string | null;
  channelName: string | null;
  channelAvatarUrl: string | null;
  message?: string;
  profiles: StudioChromeProfileItem[];
  proxyPool?: StudioProxyPoolItem[];
  safetyGuards?: StudioSafetyGuardsState;
};

type BatchDelayPreset = "fast" | "natural" | "extra_safe";

type Stage4LiveLogEntry = {
  id: number;
  time: string;
  level: "info" | "step" | "success" | "warn" | "error";
  step: string;
  message: string;
};

let stage4LogSeq = 0;
function formatClockTimeNow(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function normalizeLocalTitleForDup(title: string): string {
  return (title || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function normalizeLocalFileBaseForDup(filename: string): string {
  const leaf = (filename || "").split(/[\\/]/).pop() || filename || "";
  const cleaned = leaf
    .replace(/\.(mp4|mov|mkv|webm)$/i, "")
    .replace(/^(dl_|clipper_|final_|dharma_16x9_|Clip_)/i, "")
    .replace(/_\d{9,}$/i, "")
    .toLowerCase()
    .trim();
  return cleaned || leaf.toLowerCase().trim();
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DEMO_STORAGE_KEY = "yt_bulk_scheduler_demo_videos_v2";
let bridgeRequestSeq = 0;
function createBridgeRequestId(prefix: string): string {
  bridgeRequestSeq += 1;
  return `${prefix}_${bridgeRequestSeq}`;
}

let activeClipperOriginRef = "http://localhost:5000";

function setActiveClipperOrigin(serverUrl?: string): string {
  if (typeof serverUrl === "string" && serverUrl.startsWith("http")) {
    try {
      const u = new URL(serverUrl);
      activeClipperOriginRef = u.origin;
      return activeClipperOriginRef;
    } catch {
      // ignore invalid url
    }
  }
  return activeClipperOriginRef;
}

function getClipperBaseOrigin(): string {
  if (activeClipperOriginRef && activeClipperOriginRef !== "http://localhost:5000") {
    return activeClipperOriginRef;
  }
  if (typeof window === "undefined") return "http://localhost:5000";
  const host = window.location.hostname || "localhost";
  return `http://${host}:5000`;
}

function isAllowedClipperOrigin(origin: string): boolean {
  if (
    origin === "http://localhost:5000" ||
    origin === "http://127.0.0.1:5000" ||
    origin === activeClipperOriginRef
  ) {
    return true;
  }
  if (typeof window !== "undefined") {
    const activeOrigin = `http://${window.location.hostname}:5000`;
    if (origin === activeOrigin) return true;
  }
  return false;
}

function rewriteClipperUrlToCurrentHost(
  rawUrl: string,
  preferredOrigin?: string
): string {
  try {
    const base = new URL(preferredOrigin || getClipperBaseOrigin());
    const parsed = new URL(rawUrl);
    parsed.protocol = base.protocol;
    parsed.hostname = base.hostname;
    parsed.port = base.port || "5000";
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export default function Home() {
  const { data: session, status } = useSession();
  const [lang, setLang] = useState<Lang>("km");

  // Pipeline Active Stage (1: Download, 2: Clipper Pro, 3: Thumbnail & Title, 4: Post & Schedule)
  const [activeStage, setActiveStageState] = useState<PipelineStage>(1);
  const [hasMountedStage2, setHasMountedStage2] = useState(false);
  const setActiveStage = useCallback((stage: PipelineStage) => {
    if (stage === 2) setHasMountedStage2(true);
    setActiveStageState(stage);
  }, []);

  // Auth, Chrome Studio Automation & Demo Mode state
  const [oauthConfigured, setOauthConfigured] = useState<boolean | null>(null);
  const [maskedClientId, setMaskedClientId] = useState<string>("");
  const [showOAuthSetupModal, setShowOAuthSetupModal] = useState(false);
  const [oauthClientIdInput, setOauthClientIdInput] = useState("");
  const [oauthClientSecretInput, setOauthClientSecretInput] = useState("");
  const [showOAuthSecret, setShowOAuthSecret] = useState(false);
  const [savingOAuthConfig, setSavingOAuthConfig] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [studioBrowserMode, setStudioBrowserMode] = useState(false);
  const [activeChromeProfileId, setActiveChromeProfileId] = useState<string>("profile_1");
  const [studioBrowser, setStudioBrowser] = useState<StudioBrowserStatusState>({
    profileId: "profile_1",
    profileLabel: "ឆានែល Chrome #1",
    cdpPort: 9225,
    browserRunning: false,
    loggedIn: false,
    needsLogin: true,
    channelId: null,
    channelName: null,
    channelAvatarUrl: null,
    profiles: [],
  });
  const [studioBrowserLoading, setStudioBrowserLoading] = useState(false);
  const [silentBackgroundChrome, setSilentBackgroundChrome] = useState(true);
  const [autoCloseChromeAfterLogin, setAutoCloseChromeAfterLogin] = useState(true);
  const [pendingLoginCapture, setPendingLoginCapture] = useState<{
    profileId: string;
    mode: "first_login" | "brand_capture";
    previousChannelId: string | null;
  } | null>(null);
  const [studioPauseBeforePublish, setStudioPauseBeforePublish] = useState(false);
  const [stage4LiveLogs, setStage4LiveLogs] = useState<Stage4LiveLogEntry[]>([]);
  const stage4LogContainerRef = useRef<HTMLDivElement | null>(null);
  const [showChromeProfilesModal, setShowChromeProfilesModal] = useState(false);
  const [newChromeProfileLabel, setNewChromeProfileLabel] = useState("");
  const [newChromeProfileProxy, setNewChromeProfileProxy] = useState("");
  const [creatingChromeProfile, setCreatingChromeProfile] = useState(false);
  const [editingProxyProfileId, setEditingProxyProfileId] = useState<string | null>(null);
  const [editingProxyValue, setEditingProxyValue] = useState("");
  const [editingProxyRotateValue, setEditingProxyRotateValue] = useState("");
  const [showProxyPoolPanel, setShowProxyPoolPanel] = useState(false);
  const [proxyPoolBulkText, setProxyPoolBulkText] = useState("");
  const [importingProxyPool, setImportingProxyPool] = useState(false);
  const [testingProxyKey, setTestingProxyKey] = useState<string | null>(null);
  const [autoAssignProxyOnCreate, setAutoAssignProxyOnCreate] = useState(true);
  const [addingBrandProfileId, setAddingBrandProfileId] = useState<string | null>(null);
  const [newBrandChannelInput, setNewBrandChannelInput] = useState("");
  const [newBrandChannelName, setNewBrandChannelName] = useState("");
  const [savingBrandChannel, setSavingBrandChannel] = useState(false);
  const [checkingPublicIp, setCheckingPublicIp] = useState(false);
  const [staggerCrossChannelSchedule, setStaggerCrossChannelSchedule] = useState(true);
  const [chromeBatchDelayPreset, setChromeBatchDelayPreset] =
    useState<BatchDelayPreset>("natural");

  // Multi-Channel Vault & Selected Target Channel
  const [channelsList, setChannelsList] = useState<ChannelInfo[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string>("");

  // Stage 1: Downloaded / Imported local files
  const [downloadUrlsText, setDownloadUrlsText] = useState("");
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadedFiles, setDownloadedFiles] = useState<LocalClipItem[]>([]);

  // Stage 2: Khmer Video Clipper Pro Bridge state
  const [clipperOnline, setClipperOnline] = useState(false);
  const [clipperRemoteHost, setClipperRemoteHost] = useState<string | null>(null);
  const [clipperStretchBugDetected, setClipperStretchBugDetected] = useState(false);
  const [checkingClipperStretch, setCheckingClipperStretch] = useState(false);
  const [stage4PlayingIds, setStage4PlayingIds] = useState<Record<string, boolean>>({});
  const [staleClipperCount, setStaleClipperCount] = useState(0);
  const [clipperFolderExists, setClipperFolderExists] = useState<boolean | null>(null);
  const [serverLanIps, setServerLanIps] = useState<string[]>([]);
  const [clipperClips, setClipperClips] = useState<LocalClipItem[]>([]);
  const [loadingClipper, setLoadingClipper] = useState(false);
  const [showEmbeddedClipper, setShowEmbeddedClipper] = useState(true);
  const [clipperIframeUrl, setClipperIframeUrl] = useState(
    "http://localhost:5000/?mode=youtube&v=98#screen3"
  );
  const clipperIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [clipperLiveFrames, setClipperLiveFrames] = useState<
    Record<string, { dataUrl: string; hasEdits: boolean; capturedAt: number }>
  >({});
  const [stage3UseRawVideo, setStage3UseRawVideo] = useState(false);
  const [singlePassProgress, setSinglePassProgress] = useState(0);
  const [activeClipperItemId, setActiveClipperItemId] = useState<string>("");
  const [editedClipIds, setEditedClipIds] = useState<string[]>([]);
  const [stage2SelectedOutputIds, setStage2SelectedOutputIds] = useState<string[]>([]);
  const [showClipperProjectSamples, setShowClipperProjectSamples] = useState(false);

  // Local Pipeline Queue (Single Source of Truth synced across Stage 1, 2, 3, 4)
  const [localQueue, setLocalQueue] = useState<LocalClipItem[]>([]);
  const [selectedLocalIds, setSelectedLocalIds] = useState<string[]>([]);

  // YouTube Channel Existing Videos state
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loadingVideos, setLoadingVideos] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  // Selection & Pending Changes for YouTube videos (Single Mutator Guard)
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [changes, setChanges] = useState<Record<string, VideoDraftChanges>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Stage 3: Visual Studio State (3-Column Workspace + Per-Video Memory)
  const [thumbTargetId, setThumbTargetId] = useState<string>("");
  const [stage3SourceTab, setStage3SourceTab] = useState<"production" | "channel">(
    "production"
  );
  const [stage3Tab, setStage3Tab] = useState<"overlay" | "thumbnail" | "metadata">(
    "overlay"
  );
  const [stage3MetaMode, setStage3MetaMode] = useState<"single" | "bulk">("single");
  const [stage3AutoConvert16x9, setStage3AutoConvert16x9] = useState(false);
  const [perVideoTextOverlays, setPerVideoTextOverlays] = useState<
    Record<string, VideoTextOverlayConfig>
  >({});
  const [textOverlayConfig, setTextOverlayConfig] = useState<VideoTextOverlayConfig>(
    () => createDefaultVideoTextOverlayConfig("ចាស់ៗរឹងណាស់ ប្រដៅមិនស្ដាប់")
  );
  const [textOverlayPreviewUrl, setTextOverlayPreviewUrl] = useState<string>("");
  const [isBurningOverlay, setIsBurningOverlay] = useState(false);
  const overlayStageRef = useRef<HTMLDivElement | null>(null);
  const overlayDragRef = useRef<{
    active: boolean;
    startClientX: number;
    startClientY: number;
    startPosX: number;
    startPosY: number;
  }>({
    active: false,
    startClientX: 0,
    startClientY: 0,
    startPosX: 5,
    startPosY: 66,
  });
  const [perVideoThumbConfigs, setPerVideoThumbConfigs] = useState<
    Record<string, Partial<ThumbnailDesignConfig>>
  >({});
  const [thumbConfig, setThumbConfig] = useState<ThumbnailDesignConfig>({
    themeId: "bhikkhu_pisey",
    headline: "កូនស្ដី",
    subheadline: "ឱ្យម្ដាយ",
    episodeBadge: "",
    textColor: "#38f814",
    line2Color: "#0038ff",
    accentColor: "#ffffff",
    showKhmerBorder: false,
    backgroundDataUrl: "/bhikkhu_pisey_default.jpg",
    storyLeftDataUrl: "/dharma_story_default.jpg",
    dimOverlay: 0.35,
  });
  const [thumbPreviewUrl, setThumbPreviewUrl] = useState<string>("");
  const [isGeneratingThumb, setIsGeneratingThumb] = useState(false);
  const [isConverting16x9, setIsConverting16x9] = useState(false);
  const [cropTopPercent, setCropTopPercent] = useState(30);
  const [trimOutroSeconds, setTrimOutroSeconds] = useState(5);

  // Stage 3: Bulk Metadata Config
  const [bulkMetaConfig, setBulkMetaConfig] = useState<BulkMetadataConfig>({
    titleMode: "suffix",
    titleText: " | #ភិក្ខុពិសី",
    titleReplaceWith: "",
    startNumber: 1,
    descriptionMode: "append",
    descriptionText:
      "ព្រះធម៌ទេសនាដោយ ព្រះភិក្ខុអគ្គធម្មោ ពិសី\n\n#ភិក្ខុពិសី #ព្រះភិក្ខុអគ្គធម្មោពិសី #ទេសនា #ព្រះធម៌",
    tagsToAdd: "ភិក្ខុពិសី, ព្រះភិក្ខុអគ្គធម្មោពិសី, ទេសនា, ព្រះធម៌",
    tagsToRemove: "",
    privacyAction: "none",
    madeForKidsAction: "none",
  });

  // Stage 4: Post Mode (Draft / Public / Unlisted / Schedule) & Smart Auto-Scheduler
  const [seoRewritePkg, setSeoRewritePkg] = useState<SeoRewritePackage | null>(null);
  const [loadingSeoRewrite, setLoadingSeoRewrite] = useState(false);
  const [channelBoostStrategy, setChannelBoostStrategy] = useState<{
    niche: ChannelNicheId;
    defaultPlaylistName: string;
    defaultPinnedComment: string;
    autoImportEndScreen: boolean;
  }>({
    niche: "dhamma",
    defaultPlaylistName: "",
    defaultPinnedComment: "",
    autoImportEndScreen: true,
  });
  const [enableStage4AutoBoost, setEnableStage4AutoBoost] = useState(true);

  useEffect(() => {
    const cid = studioBrowser.channelId || selectedChannelId;
    const cname = studioBrowser.channelName || "";
    if (!cid) return;
    fetch(
      `/api/youtube/growth?channelId=${encodeURIComponent(
        cid
      )}&channelName=${encodeURIComponent(cname)}`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.config) {
          setChannelBoostStrategy({
            niche: data.config.niche,
            defaultPlaylistName: data.config.defaultPlaylistName || "",
            defaultPinnedComment: data.config.defaultPinnedComment || "",
            autoImportEndScreen: data.config.autoImportEndScreen !== false,
          });
        }
      })
      .catch(() => {});
  }, [studioBrowser.channelId, studioBrowser.channelName, selectedChannelId]);
  const [postMode, setPostMode] = useState<PostMode>("schedule");
  const [autoDeleteTempAfterUpload, setAutoDeleteTempAfterUpload] = useState(true);
  const [stage4ExportStatus, setStage4ExportStatus] = useState<string>("");
  const [stage4LastError, setStage4LastError] = useState<string>("");
  const [autoConfig, setAutoConfig] = useState<AutoScheduleConfig>(() => ({
    mode: "daily_slots",
    startDateLocal: getDefaultStartLocalDatetime(2),
    intervalValue: 24,
    intervalUnit: "hours",
    dailySlots: ["09:00", "18:00"],
    activeDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    sortOrder: "upload_asc",
  }));
  const [dailySlotsInput, setDailySlotsInput] = useState("09:00, 18:00");

  // Stage 4: Filters, Search, View Mode, CSV Import, Detail Modal
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [csvImportText, setCsvImportText] = useState("");
  const [editingVideoId, setEditingVideoId] = useState<string | null>(null);

  // Toast Notifications
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((type: ToastMessage["type"], text: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  // Centralized Mutator for YouTube Video Draft Changes (Principle 7: Single State Mutator Guard)
  const mutateVideoChange = useCallback(
    (id: string, patch: Partial<VideoDraftChanges>) => {
      setChanges((prev) => {
        const current = prev[id] || {};
        return { ...prev, [id]: { ...current, ...patch } };
      });
    },
    []
  );

  // Centralized Mutator for Local Pipeline Queue Items (Principle 7: Single State Mutator Guard)
  const mutateLocalQueueItem = useCallback(
    (id: string, patch: Partial<LocalClipItem>) => {
      setLocalQueue((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
      );
    },
    []
  );

  // Centralized Mutator for Thumbnail Config + Per-Video Memory (Principle 7)
  const updateThumbConfig = useCallback(
    (
      updater:
        | Partial<ThumbnailDesignConfig>
        | ((prev: ThumbnailDesignConfig) => ThumbnailDesignConfig)
    ) => {
      setThumbConfig((prev) => {
        const next =
          typeof updater === "function" ? updater(prev) : { ...prev, ...updater };
        if (thumbTargetId) {
          setPerVideoThumbConfigs((store) => ({
            ...store,
            [thumbTargetId]: next,
          }));
        }
        return next;
      });
    },
    [thumbTargetId]
  );

  // Centralized Mutator for Stage 3 WYSIWYG Video Text Overlay + Per-Video Memory (Principle 7)
  const updateTextOverlayConfig = useCallback(
    (
      updater:
        | Partial<VideoTextOverlayConfig>
        | ((prev: VideoTextOverlayConfig) => VideoTextOverlayConfig)
    ) => {
      setTextOverlayConfig((prev) => {
        const next =
          typeof updater === "function" ? updater(prev) : { ...prev, ...updater };
        if (thumbTargetId) {
          setPerVideoTextOverlays((store) => ({
            ...store,
            [thumbTargetId]: next,
          }));
        }
        return next;
      });
    },
    [thumbTargetId]
  );

  const updateOverlayLine = useCallback(
    (lineId: string, patch: Partial<VideoTextOverlayLine>) => {
      updateTextOverlayConfig((prev) => ({
        ...prev,
        lines: prev.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
      }));
    },
    [updateTextOverlayConfig]
  );

  const addOverlayLine = useCallback(() => {
    updateTextOverlayConfig((prev) => {
      const idx = prev.lines.length + 1;
      const newLine: VideoTextOverlayLine = {
        id: `line_${Date.now()}_${idx}`,
        text: `ជួរទី ${idx}`,
        color: idx % 2 === 1 ? "#fde047" : "#ffffff",
        strokeColor: "#000000",
        strokeWidth: 16,
        fontSize: 74,
        offsetX: 0,
      };
      return {
        ...prev,
        enabled: true,
        lines: [...prev.lines, newLine],
      };
    });
  }, [updateTextOverlayConfig]);

  const removeOverlayLine = useCallback(
    (lineId: string) => {
      updateTextOverlayConfig((prev) => ({
        ...prev,
        lines:
          prev.lines.length > 1
            ? prev.lines.filter((l) => l.id !== lineId)
            : prev.lines.map((l) => (l.id === lineId ? { ...l, text: "" } : l)),
      }));
    },
    [updateTextOverlayConfig]
  );

  // Active selected channel object
  const activeChannel = useMemo(() => {
    return (
      channelsList.find((c) => c.id === selectedChannelId) ||
      channelsList[0] ||
      null
    );
  }, [channelsList, selectedChannelId]);

  // Centralized Mutator for Chrome Studio Multi-Profile State (Principle 7)
  const applyStudioBrowserPayload = useCallback(
    (data: Partial<StudioBrowserStatusState> | null | undefined): StudioBrowserStatusState => {
      const hasSavedOrLive = Boolean(
        data?.readyForSilentPost || data?.loggedIn || data?.channelId
      );
      const nextState: StudioBrowserStatusState = {
        profileId: data?.profileId || activeChromeProfileId || "profile_1",
        profileLabel: data?.profileLabel || "ឆានែល Chrome #1",
        cdpPort: typeof data?.cdpPort === "number" ? data.cdpPort : 9225,
        browserRunning: Boolean(data?.browserRunning),
        loggedIn: Boolean(data?.loggedIn),
        needsLogin: data?.needsLogin !== undefined ? Boolean(data.needsLogin) : !hasSavedOrLive,
        readyForSilentPost: hasSavedOrLive,
        channelId: data?.channelId || null,
        channelName: data?.channelName || null,
        channelAvatarUrl: data?.channelAvatarUrl || null,
        message: data?.message || "",
        profiles: Array.isArray(data?.profiles) ? data.profiles : [],
        proxyPool: Array.isArray(data?.proxyPool) ? data.proxyPool : [],
        safetyGuards: data?.safetyGuards,
      };
      setStudioBrowser(nextState);
      setActiveChromeProfileId(nextState.profileId);
      return nextState;
    },
    [activeChromeProfileId]
  );

  // Check OAuth Status & Chrome Studio Browser Status on mount
  const refreshStudioBrowserStatus = useCallback(
    async (
      notifyOnConnect = false,
      notifyOnPending = false,
      overrideProfileId?: string
    ): Promise<StudioBrowserStatusState | null> => {
      try {
        const targetProfileId = overrideProfileId || activeChromeProfileId;
        const query = targetProfileId
          ? `?profileId=${encodeURIComponent(targetProfileId)}`
          : "";
        const res = await fetch(`/api/youtube/studio-browser${query}`, {
          cache: "no-store",
        });
        const data = (await res.json()) as StudioBrowserStatusState;
        let nextState = applyStudioBrowserPayload(data);

        const activeCapture = pendingLoginCapture;
        const capturedFirstLogin =
          activeCapture &&
          activeCapture.mode === "first_login" &&
          activeCapture.profileId === nextState.profileId &&
          nextState.loggedIn &&
          Boolean(nextState.channelId);
        const capturedNewBrand =
          activeCapture &&
          activeCapture.mode === "brand_capture" &&
          activeCapture.profileId === nextState.profileId &&
          nextState.loggedIn &&
          Boolean(nextState.channelId) &&
          nextState.channelId !== activeCapture.previousChannelId;

        if (capturedFirstLogin || capturedNewBrand) {
          setPendingLoginCapture(null);
          setStudioBrowserMode(true);
          setIsDemoMode(false);
          const detectedName = nextState.channelName || nextState.channelId || "YouTube Studio";
          if (autoCloseChromeAfterLogin) {
            try {
              const closeRes = await fetch("/api/youtube/studio-browser", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "close", profileId: nextState.profileId }),
              });
              const closedData = (await closeRes.json()) as StudioBrowserStatusState;
              if (closeRes.ok) {
                nextState = applyStudioBrowserPayload(closedData);
              }
            } catch {
              // ignore close failure
            }
            addToast(
              "success",
              capturedNewBrand
                ? `✅ បានបន្ថែម Brand Channel "${detectedName}" និងបិទ Chrome វិញស្វ័យប្រវត្តិ (0 MB RAM) — រួចរាល់ Post BG!`
                : `✅ Login ឆានែល "${detectedName}" ជោគជ័យ និងបានបិទ Chrome វិញស្វ័យប្រវត្តិ (0 MB RAM) — រួចរាល់ Post BG ជារៀងរហូត!`
            );
          } else {
            addToast(
              "success",
              capturedNewBrand
                ? `✅ បានបន្ថែម Brand Channel "${detectedName}" ចូលក្នុង ${nextState.profileLabel} រួចរាល់!`
                : `✅ ភ្ជាប់ ${nextState.profileLabel} ➔ ឆានែល "${detectedName}" ជោគជ័យ!`
            );
          }
          return nextState;
        }

        if (nextState.loggedIn || Boolean(nextState.channelId)) {
          setStudioBrowserMode(true);
          setIsDemoMode(false);
          if (notifyOnConnect && nextState.loggedIn) {
            addToast(
              "success",
              `✅ ភ្ជាប់ ${nextState.profileLabel} ➔ ឆានែលពិត "${
                nextState.channelName || "YouTube Studio"
              }" (គ្មាន Private Lock!)`
            );
          }
        } else if (notifyOnPending && nextState.message) {
          addToast("info", nextState.message);
        }
        return nextState;
      } catch {
        return null;
      }
    },
    [
      activeChromeProfileId,
      applyStudioBrowserPayload,
      addToast,
      pendingLoginCapture,
      autoCloseChromeAfterLogin,
    ]
  );

  useEffect(() => {
    fetch("/api/auth/status")
      .then((r) => r.json())
      .then((data) => {
        setOauthConfigured(Boolean(data?.oauthConfigured));
        setMaskedClientId(String(data?.maskedClientId || ""));
      })
      .catch(() => setOauthConfigured(false));

    fetch("/api/youtube/studio-browser", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: StudioBrowserStatusState) => {
        if (!data) return;
        const hasSavedOrLive = Boolean(
          data.readyForSilentPost || data.loggedIn || data.channelId
        );
        const nextState: StudioBrowserStatusState = {
          profileId: data.profileId || "profile_1",
          profileLabel: data.profileLabel || "ឆានែល Chrome #1",
          cdpPort: typeof data.cdpPort === "number" ? data.cdpPort : 9225,
          browserRunning: Boolean(data.browserRunning),
          loggedIn: Boolean(data.loggedIn),
          needsLogin: data.needsLogin !== undefined ? Boolean(data.needsLogin) : !hasSavedOrLive,
          readyForSilentPost: hasSavedOrLive,
          channelId: data.channelId || null,
          channelName: data.channelName || null,
          channelAvatarUrl: data.channelAvatarUrl || null,
          message: data.message || "",
          profiles: Array.isArray(data.profiles) ? data.profiles : [],
          proxyPool: Array.isArray(data.proxyPool) ? data.proxyPool : [],
          safetyGuards: data.safetyGuards,
        };
        setStudioBrowser(nextState);
        setActiveChromeProfileId(nextState.profileId);
        // Auto-enter Studio directly if any saved Chrome channel is already logged in (0 MB RAM Post BG Ready!)
        const anyProfileReady =
          hasSavedOrLive || nextState.profiles.some((p) => Boolean(p.channelId));
        if (anyProfileReady) {
          setStudioBrowserMode(true);
        }
      })
      .catch(() => {});
  }, []);

  // Auto-detect silently when user finishes 1st-time Login or Brand Channel Switch (no toast spam; auto-closes Chrome when done!)
  useEffect(() => {
    const waitingForBrand = Boolean(pendingLoginCapture && studioBrowser.browserRunning);
    const waitingForLogin = studioBrowser.browserRunning && !studioBrowser.loggedIn;
    if (!waitingForLogin && !waitingForBrand) return;
    const timer = setInterval(() => {
      refreshStudioBrowserStatus(true, false);
    }, 3500);
    return () => clearInterval(timer);
  }, [
    studioBrowser.browserRunning,
    studioBrowser.loggedIn,
    pendingLoginCapture,
    refreshStudioBrowserStatus,
  ]);

  // Launch or focus real visible Chrome window for 1st-time Login, Re-Login, or Brand Channel Switcher
  const handleOpenStudioChrome = useCallback(
    async (
      overrideProfileId?: string,
      opts?: { openSwitchAccount?: boolean; trackAutoClose?: boolean }
    ) => {
      const targetProfileId = overrideProfileId || activeChromeProfileId;
      const existingProf = studioBrowser.profiles.find((p) => p.id === targetProfileId);
      if (opts?.openSwitchAccount) {
        setPendingLoginCapture({
          profileId: targetProfileId,
          mode: "brand_capture",
          previousChannelId: existingProf?.channelId || null,
        });
      } else if (opts?.trackAutoClose || !existingProf?.channelId) {
        setPendingLoginCapture({
          profileId: targetProfileId,
          mode: "first_login",
          previousChannelId: existingProf?.channelId || null,
        });
      }

      setStudioBrowserLoading(true);
      try {
        const res = await fetch("/api/youtube/studio-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "open",
            profileId: targetProfileId,
            openSwitchAccount: Boolean(opts?.openSwitchAccount),
          }),
        });
        const data = (await res.json()) as StudioBrowserStatusState & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || "មិនអាចបើក Chrome YouTube Studio បានទេ");
        }

        const nextState = applyStudioBrowserPayload(data);
        setStudioBrowserMode(true);
        setIsDemoMode(false);

        if (opts?.openSwitchAccount) {
          addToast(
            "info",
            `🔄 បានបើក YouTube Switcher (${nextState.profileLabel}) ហើយ! សូមចុចជ្រើស Brand Channel រួចចូល YouTube Studio — App នឹងចាប់រក្សាទុកស្វ័យប្រវត្តិ!`
          );
        } else if (nextState.loggedIn) {
          setPendingLoginCapture(null);
          addToast(
            "success",
            `✅ ភ្ជាប់ ${nextState.profileLabel} ➔ ឆានែលពិត "${
              nextState.channelName || "YouTube Studio"
            }" — អាចបិទ Chrome វិញ ហើយប្រើ Post BG បានភ្លាម!`
          );
        } else {
          addToast(
            "info",
            nextState.message ||
              `🔑 បានបើក Chrome (${nextState.profileLabel}) ហើយ! សូម Login ឆានែល YouTube ម្ដងគត់ — ពេលចប់ App នឹងបិទ Chrome វិញស្វ័យប្រវត្តិ (0 MB RAM)!`
          );
        }
      } catch (err: unknown) {
        setPendingLoginCapture(null);
        addToast(
          "error",
          err instanceof Error ? err.message : "Failed to launch Chrome Studio"
        );
      } finally {
        setStudioBrowserLoading(false);
      }
    },
    [
      activeChromeProfileId,
      studioBrowser.profiles,
      applyStudioBrowserPayload,
      addToast,
    ]
  );

  const handleSelectChromeProfile = useCallback(
    async (nextProfileId: string, brandChannelId?: string) => {
      setActiveChromeProfileId(nextProfileId);
      setPendingLoginCapture(null);
      try {
        let next: StudioBrowserStatusState | null = null;
        if (brandChannelId) {
          const res = await fetch("/api/youtube/studio-browser", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "select_brand_channel",
              profileId: nextProfileId,
              channelId: brandChannelId,
            }),
          });
          const data = (await res.json()) as StudioBrowserStatusState & { error?: string };
          if (!res.ok) throw new Error(data.error || "មិនអាចប្ដូរ Brand Channel បានទេ");
          next = applyStudioBrowserPayload(data);
        } else {
          next = await refreshStudioBrowserStatus(false, false, nextProfileId);
        }

        if (!next) return;
        const isReady = Boolean(next.loggedIn || next.readyForSilentPost || next.channelId);
        if (isReady) {
          addToast(
            "success",
            next.browserRunning
              ? `✅ បានប្ដូរទៅឆានែល "${next.channelName || next.profileLabel}" (${next.profileLabel})`
              : `🤫 បានប្ដូរទៅឆានែល "${next.channelName || next.profileLabel}" — រួចរាល់ Post BG ភ្លាម (0 MB RAM)!`
          );
        } else {
          addToast(
            "info",
            `🔑 ${next.profileLabel} (Port ${next.cdpPort}) មិនទាន់ Login លើកដំបូងទេ — ចុច "🔑 Login លើកដំបូង" ម្ដងគត់!`
          );
        }
      } catch (err: unknown) {
        addToast(
          "error",
          err instanceof Error ? err.message : "មិនអាចប្ដូរឆានែលបានទេ"
        );
      }
    },
    [refreshStudioBrowserStatus, applyStudioBrowserPayload, addToast]
  );

  const handleAddBrandChannel = useCallback(
    async (profileId: string) => {
      if (!newBrandChannelInput.trim()) {
        addToast("error", "សូម Paste Link ឆានែល (studio.youtube.com/channel/UC...) ឬ Channel ID!");
        return;
      }
      setSavingBrandChannel(true);
      try {
        const res = await fetch("/api/youtube/studio-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "add_brand_channel",
            profileId,
            channelInput: newBrandChannelInput.trim(),
            channelName: newBrandChannelName.trim() || undefined,
          }),
        });
        const data = (await res.json()) as StudioBrowserStatusState & { error?: string };
        if (!res.ok) throw new Error(data.error || "មិនអាចបន្ថែម Brand Channel បានទេ");
        const next = applyStudioBrowserPayload(data);
        setAddingBrandProfileId(null);
        setNewBrandChannelInput("");
        setNewBrandChannelName("");
        addToast(
          "success",
          `✅ បានបន្ថែម Brand Channel "${next.channelName}" ចូល ${next.profileLabel} — រួចរាល់ Post BG!`
        );
      } catch (err: unknown) {
        addToast(
          "error",
          err instanceof Error ? err.message : "មិនអាចបន្ថែម Brand Channel បានទេ"
        );
      } finally {
        setSavingBrandChannel(false);
      }
    },
    [newBrandChannelInput, newBrandChannelName, applyStudioBrowserPayload, addToast]
  );

  const handleRemoveBrandChannel = useCallback(
    async (profileId: string, channelId: string) => {
      try {
        const res = await fetch("/api/youtube/studio-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "remove_brand_channel",
            profileId,
            channelId,
          }),
        });
        const data = (await res.json()) as StudioBrowserStatusState & { error?: string };
        if (!res.ok) throw new Error(data.error || "មិនអាចដក Brand Channel បានទេ");
        applyStudioBrowserPayload(data);
        addToast("info", "បានដក Brand Channel ចេញពីបញ្ជីរួចរាល់");
      } catch (err: unknown) {
        addToast(
          "error",
          err instanceof Error ? err.message : "មិនអាចដក Brand Channel បានទេ"
        );
      }
    },
    [applyStudioBrowserPayload, addToast]
  );

  const handleCreateChromeProfile = useCallback(
    async (andLaunchChrome: boolean) => {
      setCreatingChromeProfile(true);
      try {
        const res = await fetch("/api/youtube/studio-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create_profile",
            label: newChromeProfileLabel.trim(),
            proxyServer: newChromeProfileProxy.trim() || null,
            autoAssignFromPool: autoAssignProxyOnCreate,
          }),
        });
        const data = (await res.json()) as StudioBrowserStatusState & {
          created?: { id: string; label: string; port: number; proxyServer?: string | null };
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || "មិនអាចបង្កើត Chrome Profile ថ្មីបានទេ");
        }
        const nextState = applyStudioBrowserPayload(data);
        setNewChromeProfileLabel("");
        setNewChromeProfileProxy("");
        const autoAssignedNote = data.created?.proxyServer
          ? " · 🔒 បាន Auto-Assign Proxy ១ ដាច់ដោយឡែក!"
          : "";
        addToast(
          "success",
          `✅ បានបង្កើត Profile ដាច់ដោយឡែក "${nextState.profileLabel}" (Port ${nextState.cdpPort})${autoAssignedNote}`
        );
        if (andLaunchChrome) {
          setShowChromeProfilesModal(false);
          await handleOpenStudioChrome(nextState.profileId, { trackAutoClose: true });
        }
      } catch (err: unknown) {
        addToast(
          "error",
          err instanceof Error ? err.message : "Failed to create profile"
        );
      } finally {
        setCreatingChromeProfile(false);
      }
    },
    [
      newChromeProfileLabel,
      newChromeProfileProxy,
      autoAssignProxyOnCreate,
      applyStudioBrowserPayload,
      addToast,
      handleOpenStudioChrome,
    ]
  );

  const handleCheckPublicIp = useCallback(async () => {
    setCheckingPublicIp(true);
    try {
      const res = await fetch("/api/youtube/studio-browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "check_ip",
          profileId: activeChromeProfileId,
        }),
      });
      const data = (await res.json()) as StudioBrowserStatusState & { error?: string };
      if (!res.ok) throw new Error(data.error || "មិនអាចពិនិត្យ IP បានទេ");
      const next = applyStudioBrowserPayload(data);
      const ip = next.safetyGuards?.currentPublicIp;
      if (next.safetyGuards?.ipGuardWarning) {
        addToast("error", next.safetyGuards.ipGuardWarning);
      } else if (ip) {
        addToast(
          "success",
          `🌐 IP បច្ចុប្បន្នស្អាត៖ ${ip} (មិនជាន់គ្នាជាមួយឆានែលផ្សេងទេ!)`
        );
      } else {
        addToast("info", "មិនអាចទាញយក Public IP បានទេ (ពិនិត្យអ៊ីនធឺណិតបង)។");
      }
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "IP check failed");
    } finally {
      setCheckingPublicIp(false);
    }
  }, [activeChromeProfileId, applyStudioBrowserPayload, addToast]);

  const handleSaveProfileProxy = useCallback(
    async (profileId: string, proxyInput: string, rotateUrlInput = "") => {
      try {
        const res = await fetch("/api/youtube/studio-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update_profile",
            profileId,
            proxyServer: proxyInput.trim() || null,
            proxyRotateUrl: rotateUrlInput.trim() || null,
          }),
        });
        const data = (await res.json()) as StudioBrowserStatusState & { error?: string };
        if (!res.ok) throw new Error(data.error || "មិនអាចរក្សាទុក Proxy បានទេ");
        applyStudioBrowserPayload(data);
        setEditingProxyProfileId(null);
        setEditingProxyValue("");
        setEditingProxyRotateValue("");
        addToast(
          "success",
          proxyInput.trim()
            ? "🔒 បានរក្សាទុក Proxy ដាច់ដោយឡែកលើ Profile នេះរួចរាល់ (គាំទ្រ Auth ដោយគ្មាន Popup)!"
            : "🌐 បានដក Proxy ចេញ (ត្រឡប់មកប្រើ IP Wi-Fi ម៉ាស៊ីនវិញ)។"
        );
      } catch (err: unknown) {
        addToast("error", err instanceof Error ? err.message : "Failed to save proxy");
      }
    },
    [applyStudioBrowserPayload, addToast]
  );

  const handleImportProxyPool = useCallback(async () => {
    if (!proxyPoolBulkText.trim()) {
      addToast("error", "សូម Paste បញ្ជី Proxy (១ ជួរ = ១ Proxy) ជាមុនសិន!");
      return;
    }
    setImportingProxyPool(true);
    try {
      const res = await fetch("/api/youtube/studio-browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "import_proxy_pool",
          rawText: proxyPoolBulkText,
          profileId: activeChromeProfileId,
        }),
      });
      const data = (await res.json()) as StudioBrowserStatusState & {
        imported?: { added: number; skipped: number; invalidLines: string[] };
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "មិនអាចបញ្ចូល Proxy Pool បានទេ");
      applyStudioBrowserPayload(data);
      const added = data.imported?.added || 0;
      const invalidCount = data.imported?.invalidLines?.length || 0;
      if (added > 0) setProxyPoolBulkText("");
      addToast(
        added > 0 ? "success" : "info",
        `📥 បានបញ្ចូល Proxy ថ្មី ${added} (ស្ទួន ${data.imported?.skipped || 0}${
          invalidCount > 0 ? `, ខុសទម្រង់ ${invalidCount}` : ""
        })`
      );
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Import Proxy Pool failed");
    } finally {
      setImportingProxyPool(false);
    }
  }, [proxyPoolBulkText, activeChromeProfileId, applyStudioBrowserPayload, addToast]);

  const handleRemoveProxyFromPool = useCallback(
    async (proxyId: string) => {
      try {
        const res = await fetch("/api/youtube/studio-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "remove_proxy_pool",
            proxyId,
            profileId: activeChromeProfileId,
          }),
        });
        const data = (await res.json()) as StudioBrowserStatusState & { error?: string };
        if (!res.ok) throw new Error(data.error || "មិនអាចលុប Proxy បានទេ");
        applyStudioBrowserPayload(data);
      } catch (err: unknown) {
        addToast("error", err instanceof Error ? err.message : "Remove proxy failed");
      }
    },
    [activeChromeProfileId, applyStudioBrowserPayload, addToast]
  );

  const handleAutoAssignProxies = useCallback(async () => {
    try {
      const res = await fetch("/api/youtube/studio-browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "auto_assign_proxies",
          profileId: activeChromeProfileId,
        }),
      });
      const data = (await res.json()) as StudioBrowserStatusState & {
        assigned?: { assignedCount: number; unassignedProfilesRemaining: number };
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Auto-Assign Proxy បរាជ័យ");
      applyStudioBrowserPayload(data);
      const count = data.assigned?.assignedCount || 0;
      addToast(
        count > 0 ? "success" : "info",
        count > 0
          ? `⚡ បាន Auto-Assign Proxy ដាច់ដោយឡែកជូន ${count} ឆានែលរួចរាល់ (1 Channel = 1 IP)!`
          : "មិនមាន Proxy ទំនេរ ឬគ្រប់ឆានែលមាន Proxy អស់ហើយ!"
      );
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Auto-Assign Proxy failed");
    }
  }, [activeChromeProfileId, applyStudioBrowserPayload, addToast]);

  const handleTestProxy = useCallback(
    async (opts: { proxyId?: string; proxyServer?: string; key: string }) => {
      setTestingProxyKey(opts.key);
      try {
        const res = await fetch("/api/youtube/studio-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "test_proxy",
            proxyId: opts.proxyId,
            proxyServer: opts.proxyServer,
            profileId: activeChromeProfileId,
          }),
        });
        const data = (await res.json()) as StudioBrowserStatusState & {
          testResult?: {
            ok: boolean;
            exitIp: string | null;
            latencyMs: number;
            error: string | null;
          };
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || "តេស្ត Proxy បរាជ័យ");
        applyStudioBrowserPayload(data);
        if (data.testResult?.ok) {
          addToast(
            "success",
            `✅ Proxy ដើរល្អ ១០០%! IP ចេញពិត៖ ${data.testResult.exitIp} (${data.testResult.latencyMs}ms)`
          );
        } else {
          addToast(
            "error",
            `❌ Proxy មិនដំណើរការ៖ ${data.testResult?.error || "Connection failed"}`
          );
        }
      } catch (err: unknown) {
        addToast("error", err instanceof Error ? err.message : "Proxy test failed");
      } finally {
        setTestingProxyKey(null);
      }
    },
    [activeChromeProfileId, applyStudioBrowserPayload, addToast]
  );

  // Duplicate Video & Title Guard across all Chrome Profiles' upload history
  const duplicateGuardByLocalId = useMemo(() => {
    const map: Record<
      string,
      { matchedProfileName: string; matchReason: "title" | "file"; isOtherProfile: boolean }
    > = {};
    const allProfiles = studioBrowser.profiles || [];
    if (allProfiles.length === 0 || localQueue.length === 0) return map;

    for (const item of localQueue) {
      const normTitle = normalizeLocalTitleForDup(item.title);
      const baseFile = normalizeLocalFileBaseForDup(item.filename);

      for (const prof of allProfiles) {
        const history = prof.uploadHistory || [];
        const matched = history.find(
          (h) =>
            (normTitle.length >= 4 && h.normalizedTitle === normTitle) ||
            (baseFile.length >= 4 && h.baseKey === baseFile)
        );
        if (matched) {
          const isOtherProfile = prof.id !== activeChromeProfileId;
          map[item.id] = {
            matchedProfileName: prof.channelName || prof.label,
            matchReason:
              normTitle.length >= 4 && matched.normalizedTitle === normTitle
                ? "title"
                : "file",
            isOtherProfile,
          };
          // Prioritize cross-channel duplicate warning over same-channel
          if (isOtherProfile) break;
        }
      }
    }
    return map;
  }, [studioBrowser.profiles, localQueue, activeChromeProfileId]);

  const handleDeleteChromeProfile = useCallback(
    async (profileId: string) => {
      try {
        const res = await fetch("/api/youtube/studio-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "delete_profile", profileId }),
        });
        const data = (await res.json()) as StudioBrowserStatusState & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || "មិនអាចលុប Profile បានទេ");
        }
        applyStudioBrowserPayload(data);
        addToast("info", "បានដក Chrome Profile ចេញពីបញ្ជីរួចរាល់។");
      } catch (err: unknown) {
        addToast(
          "error",
          err instanceof Error ? err.message : "Failed to delete profile"
        );
      }
    },
    [applyStudioBrowserPayload, addToast]
  );

  // Connect a real YouTube channel (works even from Demo Mode or Login screen!)
  const handleConnectRealYouTubeChannel = useCallback(() => {
    if (oauthConfigured === true) {
      setIsDemoMode(false);
      signIn("google", { callbackUrl: "http://localhost:3005" }, { prompt: "select_account consent" });
    } else {
      setShowOAuthSetupModal(true);
    }
  }, [oauthConfigured]);

  const handleSaveOAuthCredentials = async (andSignIn: boolean) => {
    const cid = oauthClientIdInput.trim();
    const csec = oauthClientSecretInput.trim();
    if (!cid || !csec) {
      addToast("error", "សូមបញ្ចូលទាំង Google Client ID និង Google Client Secret!");
      return;
    }

    setSavingOAuthConfig(true);
    try {
      const res = await fetch("/api/auth/configure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: cid, clientSecret: csec }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "មិនអាចរក្សាទុក Google OAuth Keys បានទេ");
      }

      setOauthConfigured(Boolean(data.oauthConfigured));
      setMaskedClientId(String(data.maskedClientId || ""));
      setOauthClientSecretInput("");
      setShowOAuthSetupModal(false);
      addToast("success", data.message || "បានរក្សាទុក Google OAuth Keys រួចរាល់!");

      if (andSignIn) {
        setIsDemoMode(false);
        signIn("google", { callbackUrl: "http://localhost:3005" }, { prompt: "select_account consent" });
      }
    } catch (err: unknown) {
      addToast(
        "error",
        err instanceof Error ? err.message : "Failed to save OAuth credentials"
      );
    } finally {
      setSavingOAuthConfig(false);
    }
  };

  // Fetch Stage 1 Downloaded files & Stage 2 Clipper Pro clips and auto-sync into Single Source of Truth Queue
  const fetchLocalPipelineAssets = useCallback(async () => {
    setLoadingClipper(true);
    try {
      const [dlRes, clipRes] = await Promise.all([
        fetch("/api/pipeline/download"),
        fetch("/api/pipeline/clipper?autostart=1"),
      ]);
      let freshDownloads: LocalClipItem[] = [];
      let freshClipper: LocalClipItem[] = [];

      if (dlRes.ok) {
        const dlData = await dlRes.json();
        freshDownloads = dlData.files || [];
        setDownloadedFiles(freshDownloads);
      }
      if (clipRes.ok) {
        const clipData = await clipRes.json();
        if (typeof clipData.serverUrl === "string" && clipData.serverUrl) {
          const nextOrigin = setActiveClipperOrigin(clipData.serverUrl);
          setClipperIframeUrl((prev) =>
            rewriteClipperUrlToCurrentHost(prev, nextOrigin)
          );
        }
        setClipperRemoteHost(
          typeof clipData.remoteHost === "string" ? clipData.remoteHost : null
        );
        setClipperOnline(Boolean(clipData.serverOnline));
        setClipperStretchBugDetected(Boolean(clipData.stretchBugDetected));
        if (typeof clipData.folderExists === "boolean") {
          setClipperFolderExists(clipData.folderExists);
        }
        if (Array.isArray(clipData.lanIps)) {
          setServerLanIps(clipData.lanIps);
        }
        setStaleClipperCount(Number(clipData.staleClipsCount) || 0);
        freshClipper = clipData.clips || [];
        setClipperClips(freshClipper);
      }

      // Auto-sync into localQueue (preserving any existing user edits to title/description/tags/thumbnail)
      const incoming = [...freshDownloads, ...freshClipper];
      if (incoming.length === 0) {
        setLocalQueue([]);
        setSelectedLocalIds([]);
      } else {
        setLocalQueue((prev) => {
          const existingMap = new Map(prev.map((item) => [item.id, item]));
          const merged: LocalClipItem[] = [];
          const seen = new Set<string>();

          for (const item of incoming) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            const existing = existingMap.get(item.id);
            if (existing) {
              merged.push({
                ...item,
                title: existing.title,
                description: existing.description,
                tags: existing.tags,
                thumbnailUrl: existing.thumbnailUrl,
                previewCompositeUrl: existing.previewCompositeUrl,
                useCustomThumbnail: Boolean(existing.useCustomThumbnail),
                pendingTextOverlay: existing.pendingTextOverlay,
                pendingStage2Mask: existing.pendingStage2Mask,
                isTempExport: existing.isTempExport,
                publishAt: existing.publishAt,
                privacyStatus: existing.privacyStatus,
                madeForKids: existing.madeForKids,
              });
            } else {
              merged.push({
                ...item,
                useCustomThumbnail: false,
                privacyStatus: item.privacyStatus || "private",
                madeForKids: item.madeForKids ?? false,
              });
            }
          }
          return merged;
        });

        setSelectedLocalIds((prev) => {
          if (prev.length > 0) return prev;
          return incoming
            .filter((i) => i.source !== "clipper_root")
            .map((i) => i.id);
        });
      }
      return incoming;
    } catch {
      return [];
    } finally {
      setLoadingClipper(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setClipperIframeUrl((prev) => rewriteClipperUrlToCurrentHost(prev));
      fetchLocalPipelineAssets();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchLocalPipelineAssets]);

  // Listen for Export completion from embedded Clipper Pro iframe (PC Server / localhost:5000) -> Auto-sync to Stage 3!
  useEffect(() => {
    const handleClipperMessage = async (event: MessageEvent) => {
      if (!isAllowedClipperOrigin(event.origin)) return;
      const payload = event.data;
      if (!payload || payload.type !== "CLIPPER_EXPORT_COMPLETED") return;

      const exportedFilename =
        typeof payload.filename === "string" ? payload.filename : "";
      const fresh = await fetchLocalPipelineAssets();
      const matched =
        fresh.find(
          (i) =>
            i.source === "clipper" &&
            (i.filename === exportedFilename ||
              i.id === `clipper_${exportedFilename}`)
        ) || fresh.find((i) => i.source === "clipper");

      if (matched) {
        setActiveClipperItemId(matched.id);
        setThumbTargetId(matched.id);
        setSelectedLocalIds((prev) =>
          prev.includes(matched.id) ? prev : [matched.id, ...prev]
        );
        addToast(
          "success",
          `🎬 វីដេអូ "${matched.title}" ពី Clipper Pro បាន Sync ចូលផ្ទាំងទី ៣ ស្វ័យប្រវត្តិហើយ! ចុចផ្ទាំងទី ៣ ដើម្បីដាក់អក្សរ។`
        );
      } else {
        addToast(
          "info",
          "បាន Export ពី Clipper Pro រួចរាល់ — កំពុងស្កេនឃ្លីបថ្មី..."
        );
      }
    };

    window.addEventListener("message", handleClipperMessage);
    return () => window.removeEventListener("message", handleClipperMessage);
  }, [fetchLocalPipelineAssets, addToast]);

  // Capture instant 0.05s live 16:9 masked canvas snapshot from embedded Clipper Pro iframe for Stage 3 preview
  const requestClipperLiveFrame = useCallback(
    async (
      targetClipId?: string
    ): Promise<{ dataUrl: string; hasEdits: boolean } | null> => {
      const targetWindow = clipperIframeRef.current?.contentWindow;
      if (!targetWindow || !clipperOnline) return null;

      const requestId = createBridgeRequestId("frame");

      return new Promise((resolve) => {
        let settled = false;
        const finish = (
          val: { dataUrl: string; hasEdits: boolean } | null
        ) => {
          if (settled) return;
          settled = true;
          window.removeEventListener("message", onMessage);
          clearTimeout(timer);
          resolve(val);
        };

        const onMessage = (event: MessageEvent) => {
          if (!isAllowedClipperOrigin(event.origin)) return;
          const p = event.data;
          if (!p || p.type !== "CLIPPER_LIVE_FRAME_RESULT" || p.requestId !== requestId) {
            return;
          }
          if (p.ok && typeof p.dataUrl === "string" && p.dataUrl.startsWith("data:image/")) {
            const snap = {
              dataUrl: p.dataUrl as string,
              hasEdits: Boolean(p.hasEdits),
            };
            const storeKey = targetClipId || activeClipperItemId || thumbTargetId;
            if (storeKey) {
              setClipperLiveFrames((prev) => ({
                ...prev,
                [storeKey]: { ...snap, capturedAt: Date.now() },
              }));
              setStage3UseRawVideo(false);
            }
            finish(snap);
          } else {
            finish(null);
          }
        };

        const timer = setTimeout(() => finish(null), 2000);
        window.addEventListener("message", onMessage);
        try {
          targetWindow.postMessage(
            { type: "CLIPPER_CAPTURE_LIVE_FRAME", requestId },
            getClipperBaseOrigin()
          );
        } catch {
          finish(null);
        }
      });
    },
    [clipperOnline, activeClipperItemId, thumbTargetId]
  );

  // Stage 2 Clipboard Bridge: forward Ctrl+V images/media from parent window into embedded Clipper Pro iframe
  useEffect(() => {
    if (activeStage !== 2) return;

    const handleStage2Paste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable
      ) {
        return;
      }

      const files: File[] = [];
      if (e.clipboardData?.files && e.clipboardData.files.length > 0) {
        files.push(...Array.from(e.clipboardData.files));
      } else if (e.clipboardData?.items && e.clipboardData.items.length > 0) {
        for (const item of Array.from(e.clipboardData.items)) {
          if (item.kind === "file") {
            const f = item.getAsFile();
            if (f) files.push(f);
          }
        }
      }

      if (files.length === 0 && e.clipboardData) {
        const html = e.clipboardData.getData("text/html") || "";
        const imgDataMatch = html.match(/src=["'](data:image\/[^"']+)["']/i);
        if (imgDataMatch?.[1]) {
          try {
            const res = await fetch(imgDataMatch[1]);
            const blob = await res.blob();
            files.push(
              new File([blob], "clipboard_image.png", {
                type: blob.type || "image/png",
              })
            );
          } catch {
            // ignore data URL conversion failure
          }
        }
      }

      if (files.length === 0) return;

      if (!clipperOnline || !showEmbeddedClipper) {
        addToast(
          "error",
          "សូមបើកផ្ទាំង Clipper Pro (Port 5000) ជាមុនសិន ទើបអាច Paste រូបភាពចូលបាន។"
        );
        return;
      }

      const targetWindow = clipperIframeRef.current?.contentWindow;
      if (!targetWindow) return;

      e.preventDefault();
      try {
        const payloadFiles: Array<{
          name: string;
          mimeType: string;
          buffer: ArrayBuffer;
        }> = [];
        const transferables: ArrayBuffer[] = [];

        for (const file of files) {
          const buffer = await file.arrayBuffer();
          payloadFiles.push({
            name: file.name || "clipboard_image.png",
            mimeType: file.type || "image/png",
            buffer,
          });
          transferables.push(buffer);
        }

        targetWindow.postMessage(
          { type: "CLIPPER_PASTE_MEDIA", files: payloadFiles },
          getClipperBaseOrigin(),
          transferables
        );
      } catch {
        addToast("error", "មិនអាចបញ្ជូនរូបភាពពី Clipboard ចូល Clipper Pro បានទេ។");
      }
    };

    window.addEventListener("paste", handleStage2Paste);
    return () => window.removeEventListener("paste", handleStage2Paste);
  }, [activeStage, clipperOnline, showEmbeddedClipper, addToast]);

  // Render live thumbnail preview whenever thumbConfig changes
  useEffect(() => {
    let active = true;
    renderThumbnailToDataUrl(thumbConfig, 1)
      .then((url) => {
        if (active && url) setThumbPreviewUrl(url);
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [thumbConfig]);

  // Render live 100% WYSIWYG transparent PNG text overlay whenever textOverlayConfig changes
  useEffect(() => {
    let active = true;
    renderVideoTextOverlayPngDataUrl(textOverlayConfig, 1280, 720, 1)
      .then((url) => {
        if (active) setTextOverlayPreviewUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [textOverlayConfig]);

  // Enter Demo Mode
  const startDemoMode = useCallback(() => {
    setIsDemoMode(true);
    setChannelsList(DEMO_CHANNELS);
    setSelectedChannelId(DEMO_CHANNELS[0].id);
    setError("");
    try {
      const saved = localStorage.getItem(DEMO_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setVideos(parsed);
          setCheckedIds(
            parsed
              .filter((v: VideoItem) => v.privacyStatus === "private" && !v.publishAt)
              .map((v: VideoItem) => v.id)
          );
          return;
        }
      }
    } catch {
      // ignore
    }
    setVideos(INITIAL_DEMO_VIDEOS);
    setCheckedIds(
      INITIAL_DEMO_VIDEOS.filter(
        (v) => v.privacyStatus === "private" && !v.publishAt
      ).map((v) => v.id)
    );
  }, []);

  const resetDemoData = useCallback(() => {
    try {
      localStorage.removeItem(DEMO_STORAGE_KEY);
    } catch {
      // ignore
    }
    setVideos(INITIAL_DEMO_VIDEOS);
    setChanges({});
    setCheckedIds(
      INITIAL_DEMO_VIDEOS.filter(
        (v) => v.privacyStatus === "private" && !v.publishAt
      ).map((v) => v.id)
    );
    addToast("info", "បានកំណត់ទិន្នន័យ Demo ឡើងវិញរួចរាល់។");
  }, [addToast]);

  // Sync Channel Vault and Fetch Videos for Selected Channel
  const fetchVaultAndChannelVideos = useCallback(
    async (targetChId?: string) => {
      setLoadingVideos(true);
      setError("");
      try {
        const vaultRes = await fetch("/api/youtube/channels-vault");
        const vaultData = await vaultRes.json();
        const loadedChannels: ChannelInfo[] = vaultData.channels || [];
        setChannelsList(loadedChannels);

        const chToUse =
          loadedChannels.find((c) => c.id === (targetChId || selectedChannelId)) ||
          loadedChannels[0];

        if (!chToUse) {
          throw new Error("រកមិនឃើញឆានែល YouTube នៅលើគណនីនេះទេ។");
        }

        if (!selectedChannelId || targetChId) {
          setSelectedChannelId(chToUse.id);
        }

        const videosRes = await fetch(
          `/api/youtube/videos?channelId=${encodeURIComponent(
            chToUse.id
          )}&playlistId=${encodeURIComponent(
            chToUse.uploadsPlaylistId || ""
          )}&privacy=all&maxPages=2`
        );
        const videosData = await videosRes.json();
        if (!videosRes.ok) {
          throw new Error(videosData.error || "បរាជ័យក្នុងការទាញយកវីដេអូ");
        }

        const fetchedVideos: VideoItem[] = videosData.videos || [];
        setVideos(fetchedVideos);
        setNextPageToken(videosData.nextPageToken || null);
        setCheckedIds(
          fetchedVideos
            .filter((v) => v.privacyStatus === "private" && !v.publishAt)
            .map((v) => v.id)
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "An error occurred";
        setError(msg);
      } finally {
        setLoadingVideos(false);
      }
    },
    [selectedChannelId]
  );

  const accessToken = session?.accessToken;
  useEffect(() => {
    if (accessToken && !isDemoMode) {
      const timer = setTimeout(() => {
        fetchVaultAndChannelVideos();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [accessToken, isDemoMode, fetchVaultAndChannelVideos]);

  // Switch active channel handler
  const handleSelectChannel = async (newChannelId: string) => {
    setSelectedChannelId(newChannelId);
    setChanges({});
    if (isDemoMode) {
      const found = DEMO_CHANNELS.find((c) => c.id === newChannelId);
      addToast("info", `បានប្ដូរទៅឆានែល៖ ${found?.title || newChannelId}`);
      return;
    }
    await fetchVaultAndChannelVideos(newChannelId);
    addToast("info", "បានប្ដូរឆានែលត្រូវផុសរួចរាល់!");
  };

  // ==================== STAGE 1 HANDLERS (DOWNLOAD & IMPORT) ====================
  const handleDownloadUrls = async () => {
    const urls = downloadUrlsText
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      addToast("error", "សូមបញ្ចូល Link វីដេអូយ៉ាងតិច ១ ជាមុនសិន។");
      return;
    }
    setIsDownloading(true);
    try {
      const res = await fetch("/api/pipeline/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "download_url", urls }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Download failed");

      setDownloadedFiles(data.files || []);
      if (data.errors && data.errors.length > 0) {
        addToast("error", data.errors[0].error);
      } else {
        setDownloadUrlsText("");
        addToast("success", `ទាញយកវីដេអូបានជោគជ័យ (${urls.length})!`);
      }
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Download failed");
    } finally {
      setIsDownloading(false);
    }
  };

  const handleLocalFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setIsDownloading(true);
    try {
      const formData = new FormData();
      Array.from(fileList).forEach((f) => formData.append("files", f));
      const res = await fetch("/api/pipeline/download", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to import file");
      setDownloadedFiles(data.files || []);
      addToast("success", `បាននាំចូលវីដេអូ ${fileList.length} ចូលក្នុងដំណាក់កាលទី ១!`);
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Import failed");
    } finally {
      setIsDownloading(false);
      e.target.value = "";
    }
  };

  const handleSendToClipperPro = async (
    item: LocalClipItem,
    switchToStage2 = true
  ) => {
    try {
      // Sync active clip across both Stage 2 and Stage 3!
      setActiveClipperItemId(item.id);
      setThumbTargetId(item.id);
      setStage3SourceTab("production");

      if (!clipperOnline) {
        const startRes = await fetch("/api/pipeline/clipper", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "start_server" }),
        });
        const startData = await startRes.json().catch(() => ({}));
        if (startRes.ok && startData?.serverOnline) {
          setClipperOnline(true);
        }
      }

      let streamPath = `/output_clips/${encodeURIComponent(item.filename)}`;
      let toastMsg = `កំពុងបើក "${item.title}" ក្នុង Clipper Pro!`;

      if (item.source === "downloads") {
        const res = await fetch("/api/pipeline/download", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "send_to_clipper",
            filename: item.filename,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to send to Clipper Pro");
        streamPath = data.clipperStreamPath || streamPath;
        toastMsg = data.message || toastMsg;
      }

      const targetUrl = `${getClipperBaseOrigin()}/?autoload_video=${encodeURIComponent(
        streamPath
      )}&title=${encodeURIComponent(
        item.title
      )}&dur=600&mode=youtube&t=${Date.now()}#screen3`;

      setClipperIframeUrl(targetUrl);
      setShowEmbeddedClipper(true);
      addToast("success", toastMsg);
      await fetchLocalPipelineAssets();
      if (switchToStage2) {
        setActiveStage(2);
      }
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Error");
    }
  };

  // Single Synced Production Clips List used identically by BOTH Stage 2 AND Stage 3!
  const productionClips = useMemo(() => {
    const base = localQueue.length > 0 ? localQueue : [...downloadedFiles, ...clipperClips];
    const map = new Map<string, LocalClipItem>();
    for (const item of base) {
      if (!showClipperProjectSamples && item.source === "clipper_root") continue;
      if (!map.has(item.id)) map.set(item.id, item);
    }
    return Array.from(map.values());
  }, [localQueue, downloadedFiles, clipperClips, showClipperProjectSamples]);

  const stage2AllClips = productionClips;

  const visibleClipperOutputClips = useMemo(() => {
    return clipperClips.filter(
      (c) => showClipperProjectSamples || c.source !== "clipper_root"
    );
  }, [clipperClips, showClipperProjectSamples]);

  const hiddenSampleClipsCount = useMemo(() => {
    return clipperClips.filter((c) => c.source === "clipper_root").length;
  }, [clipperClips]);

  const activeClipperIndex = useMemo(() => {
    if (stage2AllClips.length === 0) return -1;
    const idx = stage2AllClips.findIndex((c) => c.id === activeClipperItemId);
    return idx >= 0 ? idx : 0;
  }, [stage2AllClips, activeClipperItemId]);

  const activeClipperItem =
    activeClipperIndex >= 0 ? stage2AllClips[activeClipperIndex] : null;

  const handleStepClipperClip = (delta: -1 | 1) => {
    if (stage2AllClips.length === 0) return;
    const nextIdx =
      (activeClipperIndex + delta + stage2AllClips.length) %
      stage2AllClips.length;
    handleSendToClipperPro(stage2AllClips[nextIdx], false);
  };

  const toggleMarkClipDone = (id: string) => {
    setEditedClipIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  // 1-Click Convert TikTok 9:16 -> YouTube 16:9 Split-Screen Dharma Video + Thumbnail (Matches KK4AfikOeQA)
  const handleConvertTikTokToDharma16x9 = async (item: LocalClipItem) => {
    setIsConverting16x9(true);
    addToast(
      "info",
      `កំពុងបម្លែង "${item.filename}" ទៅជា 16:9 YouTube (កាត់អក្សរខាងលើ ${cropTopPercent}% + ដាក់រូបសាច់រឿងឆ្វេង + កាត់ចុង ${trimOutroSeconds}s)...`
    );
    try {
      let monkFrameUrl = thumbConfig.backgroundDataUrl;
      if (!monkFrameUrl) {
        try {
          monkFrameUrl = await captureVideoFrameToDataUrl(item.streamUrl, 0.2);
        } catch {
          monkFrameUrl = null;
        }
      }

      const activeThumbConfig: ThumbnailDesignConfig = {
        ...thumbConfig,
        themeId: "bhikkhu_pisey",
        backgroundDataUrl: monkFrameUrl,
      };

      const [overlayPngDataUrl, thumbnailJpgDataUrl] = await Promise.all([
        renderDharmaSplitOverlayPngDataUrl(activeThumbConfig, 1),
        renderThumbnailToDataUrl(activeThumbConfig, 1),
      ]);

      const combinedTitle = `${thumbConfig.headline}${thumbConfig.subheadline} | #ភិក្ខុពិសី`;

      const res = await fetch("/api/pipeline/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "render_dharma_16_9",
          filename: item.filename,
          overlayPngDataUrl,
          thumbnailJpgDataUrl,
          cleanTitle: combinedTitle,
          cropTopPercent,
          trimOutroSeconds,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "16:9 conversion failed");

      setDownloadedFiles(data.files || []);
      await fetchLocalPipelineAssets();

      if (data.createdItem) {
        const enriched: LocalClipItem = {
          ...data.createdItem,
          title: combinedTitle,
          thumbnailUrl: thumbnailJpgDataUrl,
        };
        setLocalQueue((prev) => {
          const filtered = prev.filter((i) => i.id !== enriched.id);
          return [enriched, ...filtered];
        });
        setSelectedLocalIds((prev) =>
          Array.from(new Set([enriched.id, ...prev]))
        );
        setThumbTargetId(enriched.id);
      }

      addToast("success", data.message || "បម្លែងវីដេអូ 16:9 ស្ទីលព្រះភិក្ខុពិសី ជោគជ័យ!");
      setActiveStage(3);
    } catch (err: unknown) {
      addToast(
        "error",
        err instanceof Error ? err.message : "Failed to convert 16:9"
      );
    } finally {
      setIsConverting16x9(false);
    }
  };

  const addClipsToPipelineStage3 = (items: LocalClipItem[]) => {
    if (items.length === 0) {
      addToast("error", "សូមជ្រើសរើសវីដេអូយ៉ាងតិច ១ ជាមុនសិន។");
      return;
    }
    setStage3SourceTab("production");
    setLocalQueue((prev) => {
      const map = new Map(prev.map((i) => [i.id, i]));
      for (const item of items) {
        const existing = map.get(item.id);
        map.set(item.id, {
          ...item,
          title: existing?.title || item.title,
          thumbnailUrl: existing?.thumbnailUrl || item.thumbnailUrl,
          privacyStatus: existing?.privacyStatus || "private",
          madeForKids: existing?.madeForKids ?? false,
        });
      }
      return Array.from(map.values());
    });
    setSelectedLocalIds((prev) => {
      const set = new Set([...prev, ...items.map((i) => i.id)]);
      return Array.from(set);
    });
    if (items[0]) {
      setThumbTargetId(items[0].id);
      setActiveClipperItemId(items[0].id);
      const lines = extractShortDharmaHookLines(items[0].title);
      setThumbConfig((prev) => ({
        ...prev,
        headline: lines.line1,
        subheadline: lines.line2,
      }));
      // Automatically capture frame from the selected video and clean its wall background
      captureVideoFrameToDataUrl(items[0].streamUrl, 0.25)
        .then(async (rawFrameUrl) => {
          setThumbConfig((prev) => ({
            ...prev,
            backgroundDataUrl: rawFrameUrl,
          }));
          try {
            const rmRes = await fetch("/api/pipeline/rmbg", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ imageDataUrl: rawFrameUrl }),
            });
            const rmData = await rmRes.json();
            if (rmRes.ok && rmData.cleanedDataUrl) {
              setThumbConfig((prev) => ({
                ...prev,
                backgroundDataUrl: rmData.cleanedDataUrl,
              }));
            }
          } catch {
            // keep raw frame if rmbg fails
          }
        })
        .catch(() => {});
    }
    setActiveStage(3);
    addToast(
      "success",
      `បានបញ្ជូនឃ្លីប ${items.length} ទៅកាន់ដំណាក់កាលទី ៣ រួចរាល់!`
    );
  };

  // ==================== STAGE 2 HANDLERS (KHMER VIDEO CLIPPER PRO) ====================
  const handleStartClipperServer = async () => {
    setLoadingClipper(true);
    try {
      const res = await fetch("/api/pipeline/clipper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start_server" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to start Clipper Pro");
      const isOnline = Boolean(data.serverOnline);
      setClipperOnline(isOnline);
      if (isOnline) {
        const resolvedOrigin =
          typeof data.serverUrl === "string" && data.serverUrl
            ? setActiveClipperOrigin(data.serverUrl)
            : getClipperBaseOrigin();
        if (typeof data.remoteHost === "string") {
          setClipperRemoteHost(data.remoteHost);
        }
        setClipperIframeUrl((prev) => {
          try {
            const url = new URL(rewriteClipperUrlToCurrentHost(prev, resolvedOrigin));
            url.searchParams.set("t", String(Date.now()));
            return url.toString();
          } catch {
            return prev;
          }
        });
        setShowEmbeddedClipper(true);
        addToast("success", data.message);
      } else {
        addToast("error", data.message || "Port 5000 មិនទាន់ឆ្លើយតបទេ");
      }
      await fetchLocalPipelineAssets();
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Error");
    } finally {
      setLoadingClipper(false);
    }
  };

  const handleClearClipperClips = async (targetFilename?: string) => {
    setLoadingClipper(true);
    try {
      const res = await fetch("/api/pipeline/clipper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          targetFilename
            ? { action: "delete_clip", filename: targetFilename }
            : { action: "clear_clips" }
        ),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to clear clips");
      await fetchLocalPipelineAssets();
      addToast(
        "success",
        targetFilename
          ? `🧹 បានដកឃ្លីប "${targetFilename}" ចេញពីបញ្ជីរួចរាល់!`
          : `🧹 បានសម្អាតឃ្លីបសល់ចាស់ៗរួចរាល់!`
      );
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Error clearing clips");
    } finally {
      setLoadingClipper(false);
    }
  };

  const handleRecheckClipperStretchStatus = async () => {
    setCheckingClipperStretch(true);
    try {
      const res = await fetch("/api/pipeline/clipper?checkStretch=1", {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("មិនអាចពិនិត្យ Clipper Pro Server បានទេ");
      const data = await res.json();
      const stillBuggy = Boolean(data.stretchBugDetected);
      setClipperStretchBugDetected(stillBuggy);
      if (stillBuggy) {
        addToast(
          "error",
          `⚠️ PC Server (${data.remoteHost || "localhost"}:5000) មិនទាន់បានជួសជុលទេ — សូមចុច Fix-Clipper-Stretch.bat លើ PC Server សិន!`
        );
      } else {
        // Auto-bust Clipper iframe cache so it immediately loads the patched app.js!
        const origin =
          typeof data.serverUrl === "string" && data.serverUrl
            ? setActiveClipperOrigin(data.serverUrl)
            : getClipperBaseOrigin();
        setClipperIframeUrl(
          `${origin}/?mode=youtube&v=${Date.now()}#screen3`
        );
        addToast(
          "success",
          "✅ បានផ្ទៀងផ្ទាត់៖ Clipper Pro ជួសជុលកំហុសវីដេអូទ្រាយរួចរាល់ ១០០%! អាច Export ស្អាតបានហើយ!"
        );
      }
    } catch (err: unknown) {
      addToast(
        "error",
        err instanceof Error ? err.message : "Error checking Clipper Pro status"
      );
    } finally {
      setCheckingClipperStretch(false);
    }
  };

  // ==================== STAGE 3 HANDLERS (THUMBNAIL & METADATA) ====================
  const handleCaptureFrameFromTargetVideo = async () => {
    const localItem =
      localQueue.find((i) => i.id === thumbTargetId) ||
      localQueue[0] ||
      clipperClips[0] ||
      downloadedFiles[0];

    if (!localItem) {
      addToast(
        "error",
        "ការចាប់ Frame ពីវីដេអូប្រើបានសម្រាប់វីដេអូក្នុងម៉ាស៊ីន (ពីជំហានទី ១ ឬ Clipper Pro)។ សម្រាប់វីដេអូលើ YouTube សូមប្រើ AI Theme ឬបង្ហោះរូបភាព។"
      );
      return;
    }

    setIsGeneratingThumb(true);
    try {
      const frameDataUrl = await captureVideoFrameToDataUrl(localItem.streamUrl, 0.25);
      setThumbConfig((prev) => ({
        ...prev,
        backgroundDataUrl: frameDataUrl,
      }));
      // Also clean the busy background wall behind the monk automatically
      try {
        const rmRes = await fetch("/api/pipeline/rmbg", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageDataUrl: frameDataUrl }),
        });
        const rmData = await rmRes.json();
        if (rmRes.ok && rmData.cleanedDataUrl) {
          setThumbConfig((prev) => ({
            ...prev,
            backgroundDataUrl: rmData.cleanedDataUrl,
          }));
        }
      } catch {
        // ignore
      }
      addToast("success", `ចាប់យក និងសម្អាតផ្ទៃខាងក្រោយរូបព្រះភិក្ខុបានជោគជ័យ!`);
    } catch (err: unknown) {
      addToast(
        "error",
        err instanceof Error ? err.message : "Failed to capture video frame"
      );
    } finally {
      setIsGeneratingThumb(false);
    }
  };

  // Reusable Single-Item FFmpeg Export Engine (invoked exclusively from Stage 4: Export & Post or Export to PC)
  const exportSingleLocalItemForStage4 = async (
    item: LocalClipItem,
    onProgressPct?: (pct: number) => void
  ): Promise<LocalClipItem> => {
    const overlayCfg = item.pendingTextOverlay || null;
    const hasVisibleText = Boolean(
      overlayCfg &&
        overlayCfg.enabled &&
        (overlayCfg.lines.some((l) => l.text.trim().length > 0) ||
          Boolean(overlayCfg.episodeBadge.trim()) ||
          overlayCfg.showKhmerBorder)
    );

    const liveSnap = clipperLiveFrames[item.id];
    const hasLiveStage2Edits = Boolean(
      (item.pendingStage2Mask || liveSnap?.hasEdits) &&
        clipperOnline &&
        clipperIframeRef.current?.contentWindow &&
        !item.filename.startsWith("final_") &&
        (!activeClipperItemId || item.id === activeClipperItemId)
    );

    if (!hasVisibleText && !hasLiveStage2Edits) {
      return item;
    }

    const overlayPngDataUrl =
      hasVisibleText && overlayCfg
        ? await renderVideoTextOverlayPngDataUrl(overlayCfg, 1920, 1080, 1)
        : null;

    // === PATH A: SINGLE-PASS 1080p FFMPEG EXPORT THROUGH CLIPPER PRO (Mask + Track-2 + Stage 3 Text PNG!) ===
    if (hasLiveStage2Edits && clipperIframeRef.current?.contentWindow) {
      const requestId = createBridgeRequestId("s3exp");

      const exportResult = await new Promise<{
        ok: boolean;
        filename?: string;
        clipUrl?: string;
        error?: string;
      }>((resolve) => {
        let settled = false;
        const finish = (res: {
          ok: boolean;
          filename?: string;
          clipUrl?: string;
          error?: string;
        }) => {
          if (settled) return;
          settled = true;
          window.removeEventListener("message", onMsg);
          clearTimeout(timeoutTimer);
          resolve(res);
        };

        const onMsg = (event: MessageEvent) => {
          if (!isAllowedClipperOrigin(event.origin)) return;
          const p = event.data;
          if (!p || p.requestId !== requestId) return;
          if (p.type === "CLIPPER_STAGE3_EXPORT_PROGRESS") {
            const pct = Number(p.progress) || 0;
            setSinglePassProgress(pct);
            onProgressPct?.(pct);
          } else if (p.type === "CLIPPER_STAGE3_EXPORT_DONE") {
            finish({
              ok: Boolean(p.ok),
              filename: typeof p.filename === "string" ? p.filename : undefined,
              clipUrl: typeof p.clipUrl === "string" ? p.clipUrl : undefined,
              error: typeof p.error === "string" ? p.error : undefined,
            });
          }
        };

        const timeoutTimer = setTimeout(
          () => finish({ ok: false, error: "Export ប្រើពេលលើសកំណត់ (Timeout)" }),
          600_000
        );
        window.addEventListener("message", onMsg);

        clipperIframeRef.current?.contentWindow?.postMessage(
          {
            type: "CLIPPER_EXPORT_WITH_STAGE3_OVERLAY",
            requestId,
            overlayPngDataUrl,
            sourceFilename: item.filename,
          },
          getClipperBaseOrigin()
        );
      });

      if (!exportResult.ok || !exportResult.filename) {
        throw new Error(
          exportResult.error || "បរាជ័យក្នុងការ Export រួមគ្នា Mask + អក្សរ"
        );
      }

      const fresh = await fetchLocalPipelineAssets();
      const exportedFilename = exportResult.filename;
      const matched =
        fresh.find(
          (i) =>
            i.source === "clipper" &&
            (i.filename === exportedFilename ||
              i.id === `clipper_${exportedFilename}`)
        ) || fresh.find((i) => i.source === "clipper");

      const exportedItem: LocalClipItem = {
        ...(matched || item),
        id: matched?.id || `clipper_${exportedFilename}`,
        filename: exportedFilename,
        source: "clipper",
        streamUrl:
          matched?.streamUrl ||
          `/api/pipeline/media?source=clipper&file=${encodeURIComponent(
            exportedFilename
          )}`,
        title: item.title,
        description: item.description,
        tags: item.tags,
        thumbnailUrl: item.useCustomThumbnail ? item.thumbnailUrl : undefined,
        previewCompositeUrl: item.previewCompositeUrl,
        useCustomThumbnail: Boolean(item.useCustomThumbnail),
        pendingTextOverlay: null,
        pendingStage2Mask: false,
        isTempExport: true,
        privacyStatus: item.privacyStatus || "private",
        publishAt: item.publishAt,
        madeForKids: item.madeForKids ?? false,
      };
      return exportedItem;
    }

    // === PATH B: DIRECT FFmpeg 1:1 PNG BURN-IN (for clips without unsaved Stage 2 edits) ===
    const res = await fetch("/api/pipeline/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "burn_text_overlay",
        source: item.source,
        filename: item.filename,
        overlayPngDataUrl,
        cleanTitle: item.title,
        saveCustomThumbnail: Boolean(item.useCustomThumbnail),
        thumbnailJpgDataUrl: item.useCustomThumbnail
          ? item.thumbnailUrl || null
          : null,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.createdItem) {
      throw new Error(data.error || "បរាជ័យក្នុងការបាញ់អក្សរចូលវីដេអូ");
    }

    if (Array.isArray(data.files)) {
      setDownloadedFiles(data.files);
    }

    return {
      ...data.createdItem,
      title: item.title,
      description: item.description,
      tags: item.tags,
      thumbnailUrl: item.useCustomThumbnail ? item.thumbnailUrl : undefined,
      previewCompositeUrl: item.previewCompositeUrl,
      useCustomThumbnail: Boolean(item.useCustomThumbnail),
      pendingTextOverlay: null,
      pendingStage2Mask: false,
      isTempExport: true,
      privacyStatus: item.privacyStatus || "private",
      publishAt: item.publishAt,
      madeForKids: item.madeForKids ?? false,
    };
  };

  // Stage 3 Instant Save (0s wait — NO FFmpeg export here! Export & Post happens in Stage 4!)
  const handleSaveStage3DesignAndGoToStage4 = async (proceedToStage4 = true) => {
    const activeLocal =
      localQueue.find((i) => i.id === thumbTargetId) ||
      localQueue.find((i) => i.id === activeClipperItemId) ||
      localQueue[0];

    if (!activeLocal) {
      if (thumbTargetId && videos.some((v) => v.id === thumbTargetId)) {
        await handleApplyThumbnailSingle();
      }
      if (proceedToStage4) setActiveStage(4);
      return;
    }

    const overlayCopy: VideoTextOverlayConfig = {
      ...textOverlayConfig,
      lines: textOverlayConfig.lines.map((l) => ({ ...l })),
    };

    const hasVisibleText =
      overlayCopy.enabled &&
      (overlayCopy.lines.some((l) => l.text.trim().length > 0) ||
        Boolean(overlayCopy.episodeBadge.trim()) ||
        overlayCopy.showKhmerBorder);

    const liveSnap = clipperLiveFrames[activeLocal.id];
    const hasStage2Edits = Boolean(
      liveSnap?.hasEdits &&
        (!activeClipperItemId || activeLocal.id === activeClipperItemId)
    );

    // Build instant lightweight 640x360 composite preview for Stage 4 card
    let compositeUrl = activeLocal.previewCompositeUrl || "";
    try {
      let baseImgUrl = liveSnap?.dataUrl || "";
      if (!baseImgUrl && activeLocal.streamUrl) {
        baseImgUrl = await captureVideoFrameToDataUrl(activeLocal.streamUrl, 0.25).catch(
          () => ""
        );
      }
      const overlayPreviewPng = hasVisibleText
        ? textOverlayPreviewUrl ||
          (await renderVideoTextOverlayPngDataUrl(overlayCopy, 1280, 720, 1))
        : null;
      if (baseImgUrl || overlayPreviewPng) {
        compositeUrl = await compositePreviewImageDataUrl(
          baseImgUrl,
          overlayPreviewPng
        );
      }
    } catch {
      // ignore preview composite error
    }

    setPerVideoTextOverlays((store) => ({
      ...store,
      [activeLocal.id]: overlayCopy,
    }));

    mutateLocalQueueItem(activeLocal.id, {
      pendingTextOverlay: hasVisibleText ? overlayCopy : null,
      pendingStage2Mask: hasStage2Edits || Boolean(activeLocal.pendingStage2Mask),
      previewCompositeUrl: compositeUrl || activeLocal.previewCompositeUrl,
    });

    setSelectedLocalIds((prev) =>
      prev.includes(activeLocal.id) ? prev : [activeLocal.id, ...prev]
    );

    addToast(
      "success",
      proceedToStage4
        ? "💾 បានរក្សាទុកការរចនាអក្សរ (០ វិនាទី)! ចុច Export & Post នៅផ្ទាំងទី ៤ ដើម្បីបង្ហោះទៅ YouTube។"
        : "💾 បានរក្សាទុកការរចនាអក្សរលើវីដេអូនេះរួចរាល់!"
    );

    if (proceedToStage4) {
      setActiveStage(4);
    }
  };

  // Stage 4 Optional Action: Export checked pending videos directly to PC Drive (keep on disk)
  const handleExportSelectedLocalItemsToPC = async () => {
    const targets = localQueue.filter((i) => selectedLocalIds.includes(i.id));
    if (targets.length === 0) {
      addToast("error", "សូមធីកជ្រើសរើសវីដេអូយ៉ាងតិច ១ ជាមុនសិន។");
      return;
    }

    setIsBurningOverlay(true);
    setSinglePassProgress(0);
    let exportedCount = 0;
    try {
      for (let idx = 0; idx < targets.length; idx++) {
        const item = targets[idx];
        const needsExport = Boolean(
          item.pendingStage2Mask ||
            item.pendingTextOverlay?.enabled ||
            clipperLiveFrames[item.id]?.hasEdits
        );
        if (!needsExport) continue;

        setStage4ExportStatus(
          `💾 កំពុង Export វីដេអូ ${idx + 1}/${targets.length} ទុកក្នុង PC (0%)...`
        );
        const exported = await exportSingleLocalItemForStage4(item, (pct) => {
          setStage4ExportStatus(
            `💾 កំពុង Export វីដេអូ ${idx + 1}/${targets.length} ទុកក្នុង PC (${pct}%)...`
          );
        });
        const keptItem: LocalClipItem = { ...exported, isTempExport: false };
        setLocalQueue((prev) => {
          const withoutOld = prev.filter(
            (i) => i.id !== item.id && i.id !== keptItem.id
          );
          return [keptItem, ...withoutOld];
        });
        setSelectedLocalIds((prev) => {
          const withoutOld = prev.filter((id) => id !== item.id);
          return Array.from(new Set([keptItem.id, ...withoutOld]));
        });
        exportedCount += 1;
      }

      if (exportedCount > 0) {
        addToast(
          "success",
          `✅ បាន Export វីដេអូ ${exportedCount} (1920×1080 16:9 Mask + អក្សរ 1:1) រក្សាទុកក្នុង PC រួចរាល់!`
        );
      } else {
        addToast(
          "info",
          "វីដេអូដែលបានជ្រើសរើសទាំងអស់ត្រូវបាន Export រួចរាល់ហើយ។"
        );
      }
    } catch (err: unknown) {
      addToast(
        "error",
        err instanceof Error ? err.message : "Export to PC failed"
      );
    } finally {
      setIsBurningOverlay(false);
      setSinglePassProgress(0);
      setStage4ExportStatus("");
    }
  };

  // Stage 3 -> Stage 4 Instant Save & Advance (NO export in Stage 3!)
  const handleRenderStage3AndProceedToStage4 = async () => {
    const activeLocal =
      localQueue.find((i) => i.id === thumbTargetId) || localQueue[0];

    if (stage3SourceTab === "production" && activeLocal) {
      // If user explicitly enabled custom thumbnail & is on Thumbnail tab, save that thumbnail too
      if (stage3Tab === "thumbnail" && activeLocal.useCustomThumbnail) {
        try {
          const thumbUrl = await renderThumbnailToDataUrl(thumbConfig, 1);
          mutateLocalQueueItem(activeLocal.id, {
            thumbnailUrl: thumbUrl,
            useCustomThumbnail: true,
          });
        } catch {
          // ignore
        }
      }
      await handleSaveStage3DesignAndGoToStage4(true);
      return;
    }

    if (thumbTargetId && videos.some((v) => v.id === thumbTargetId)) {
      await handleApplyThumbnailSingle();
    }
    setActiveStage(4);
  };

  const handleApplyThumbnailSingle = async () => {
    const targetId =
      activeStage3Item?.id ||
      thumbTargetId ||
      selectedLocalIds[0] ||
      checkedIds[0] ||
      localQueue[0]?.id ||
      videos[0]?.id;

    if (!targetId) {
      addToast("error", "សូមជ្រើសរើសវីដេអូដែលត្រូវដាក់ Thumbnail ជាមុនសិន។");
      return;
    }

    setIsGeneratingThumb(true);
    try {
      const dataUrl = await renderThumbnailToDataUrl(thumbConfig, 1);
      // Save on server
      const res = await fetch("/api/pipeline/thumbnail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemId: targetId,
          dataUrl,
          uploadToYouTube: !isDemoMode && !targetId.startsWith("dl_") && !targetId.startsWith("clipper_"),
          channelId: selectedChannelId,
        }),
      });
      const data = await res.json();

      // Update local state (explicitly mark useCustomThumbnail = true!)
      if (localQueue.some((i) => i.id === targetId)) {
        mutateLocalQueueItem(targetId, {
          thumbnailUrl: dataUrl,
          useCustomThumbnail: true,
        });
      }
      if (videos.some((v) => v.id === targetId)) {
        setVideos((prev) =>
          prev.map((v) => (v.id === targetId ? { ...v, thumbnailUrl: dataUrl } : v))
        );
      }

      addToast(
        "success",
        data?.youtubeUploaded
          ? "បានបង្កើត និងបាញ់រូប Thumbnail ចូល YouTube ផ្ទាល់រួចរាល់!"
          : "បានភ្ជាប់រូប AI Khmer Thumbnail ទៅកាន់វីដេអូរួចរាល់!"
      );
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Thumbnail error");
    } finally {
      setIsGeneratingThumb(false);
    }
  };

  const handleBulkGenerateThumbnails = async () => {
    const totalTargets =
      stage3SourceTab === "production"
        ? selectedLocalIds.filter((id) => productionClips.some((c) => c.id === id))
        : checkedIds;
    if (totalTargets.length === 0) {
      addToast("error", "សូមធីកជ្រើសរើសវីដេអូយ៉ាងតិច ១ ដើម្បីបង្កើត Thumbnail រួមគ្នា។");
      return;
    }

    setIsGeneratingThumb(true);
    try {
      for (let i = 0; i < totalTargets.length; i++) {
        const id = totalTargets[i];
        const localItem = localQueue.find((item) => item.id === id);
        const ytItem = videos.find((v) => v.id === id);
        const itemTitle = localItem?.title || ytItem?.title || thumbConfig.headline;

        const dataUrl = await renderThumbnailToDataUrl(
          {
            ...thumbConfig,
            headline:
              thumbConfig.headline.includes("{n}") ||
                thumbConfig.headline.includes("{0n}")
                ? thumbConfig.headline
                : itemTitle.slice(0, 65),
          },
          (bulkMetaConfig.startNumber || 1) + i
        );

        await fetch("/api/pipeline/thumbnail", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            itemId: id,
            dataUrl,
            uploadToYouTube: false,
            channelId: selectedChannelId,
          }),
        });

        if (localItem) {
          mutateLocalQueueItem(id, { thumbnailUrl: dataUrl });
        }
        if (ytItem) {
          setVideos((prev) =>
            prev.map((v) => (v.id === id ? { ...v, thumbnailUrl: dataUrl } : v))
          );
        }
      }
      addToast(
        "success",
        `បានបង្កើត AI Khmer Thumbnail រួមគ្នា (${totalTargets.length} វីដេអូ) ដោយមានលេខភាគស្វ័យប្រវត្តិ!`
      );
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Bulk thumbnail error");
    } finally {
      setIsGeneratingThumb(false);
    }
  };

  const handleApplyBulkMetadataAll = () => {
    const activeLocalTargets =
      stage3SourceTab === "production"
        ? selectedLocalIds.filter((id) => productionClips.some((c) => c.id === id))
        : [];
    const activeYtTargets = stage3SourceTab === "channel" ? checkedIds : [];
    const hasLocal = activeLocalTargets.length > 0;
    const hasYt = activeYtTargets.length > 0;
    if (!hasLocal && !hasYt) {
      addToast("error", "សូមធីកជ្រើសរើសវីដេអូយ៉ាងតិច ១ ជាមុនសិន។");
      return;
    }

    // 1. Apply to local queue items
    if (hasLocal) {
      const addTags = bulkMetaConfig.tagsToAdd
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      activeLocalTargets.forEach((id, idx) => {
        const item = localQueue.find((i) => i.id === id);
        if (!item) return;
        const seq = (bulkMetaConfig.startNumber || 1) + idx;
        const expand = (s: string) =>
          s
            .replace(/\{n\}/gi, String(seq))
            .replace(/\{0n\}/gi, String(seq).padStart(2, "0"));

        let nextTitle = item.title;
        if (bulkMetaConfig.titleMode === "prefix" && bulkMetaConfig.titleText) {
          nextTitle = `${expand(bulkMetaConfig.titleText)}${item.title}`.slice(0, 100);
        } else if (bulkMetaConfig.titleMode === "suffix" && bulkMetaConfig.titleText) {
          nextTitle = `${item.title}${expand(bulkMetaConfig.titleText)}`.slice(0, 100);
        } else if (bulkMetaConfig.titleMode === "replace" && bulkMetaConfig.titleText) {
          nextTitle = item.title
            .split(bulkMetaConfig.titleText)
            .join(expand(bulkMetaConfig.titleReplaceWith || ""))
            .slice(0, 100);
        }

        let nextDesc = item.description;
        if (bulkMetaConfig.descriptionMode === "append" && bulkMetaConfig.descriptionText) {
          nextDesc = `${item.description}\n\n${expand(bulkMetaConfig.descriptionText)}`.trim();
        } else if (
          bulkMetaConfig.descriptionMode === "prepend" &&
          bulkMetaConfig.descriptionText
        ) {
          nextDesc = `${expand(bulkMetaConfig.descriptionText)}\n\n${item.description}`.trim();
        } else if (
          bulkMetaConfig.descriptionMode === "replace" &&
          bulkMetaConfig.descriptionText
        ) {
          nextDesc = expand(bulkMetaConfig.descriptionText);
        }

        const mergedTags = Array.from(new Set([...item.tags, ...addTags]));
        mutateLocalQueueItem(id, {
          title: nextTitle,
          description: nextDesc,
          tags: mergedTags,
        });
      });
    }

    // 2. Apply to YouTube draft videos
    if (hasYt) {
      const updatedChanges = applyBulkMetadataToSelection(
        videos,
        activeYtTargets,
        changes,
        bulkMetaConfig
      );
      setChanges(updatedChanges);
    }

    addToast(
      "success",
      `បានអនុវត្តចំណងជើង ពិពណ៌នា និង Tags រួមគ្នាលើវីដេអូ ${
        activeLocalTargets.length + activeYtTargets.length
      } រួចរាល់!`
    );
  };

  // ==================== STAGE 4 COMPUTED & HANDLERS (POST & SCHEDULE) ====================
  const effectiveVideos = useMemo(() => {
    return videos.map((v) => getEffectiveVideo(v, changes[v.id]));
  }, [videos, changes]);

  // Stage 3 Production Clips (100% Synced with Stage 2!) & Channel Videos (Separated!)
  const stage3ProductionItems = useMemo(() => {
    return productionClips.map((item) => ({
      id: item.id,
      kind: "local" as const,
      title: item.title,
      description: item.description,
      tags: item.tags,
      thumbnailUrl: item.thumbnailUrl || "",
      useCustomThumbnail: Boolean(item.useCustomThumbnail),
      streamUrl: item.streamUrl,
      source: item.source,
      isChecked: selectedLocalIds.includes(item.id),
      badge: item.filename.startsWith("final_")
        ? "🔥 រួចអក្សរ"
        : item.source === "downloads"
          ? "វីដេអូដើម"
          : "ឃ្លីប Clipper",
    }));
  }, [productionClips, selectedLocalIds]);

  const stage3ChannelItems = useMemo(() => {
    return effectiveVideos.map((v) => ({
      id: v.id,
      kind: "youtube" as const,
      title: v.title,
      description: v.description,
      tags: v.tags,
      thumbnailUrl: v.thumbnailUrl || "",
      useCustomThumbnail: true,
      streamUrl: "",
      source: "youtube" as const,
      isChecked: checkedIds.includes(v.id),
      badge: v.publishAt
        ? "កំណត់ម៉ោង"
        : v.privacyStatus === "private"
          ? "Draft"
          : v.privacyStatus,
    }));
  }, [effectiveVideos, checkedIds]);

  const stage3Items =
    stage3SourceTab === "production" ? stage3ProductionItems : stage3ChannelItems;

  const activeStage3CheckedCount = useMemo(() => {
    return stage3Items.filter((i) => i.isChecked).length;
  }, [stage3Items]);

  const activeStage3Index = useMemo(() => {
    if (stage3Items.length === 0) return -1;
    const idx = stage3Items.findIndex((i) => i.id === thumbTargetId);
    if (idx >= 0) return idx;
    if (stage3SourceTab === "production" && activeClipperItemId) {
      const syncIdx = stage3Items.findIndex((i) => i.id === activeClipperItemId);
      if (syncIdx >= 0) return syncIdx;
    }
    return 0;
  }, [stage3Items, thumbTargetId, stage3SourceTab, activeClipperItemId]);

  const activeStage3Item =
    activeStage3Index >= 0 ? stage3Items[activeStage3Index] : null;
  const activeStage3LiveSnap = activeStage3Item
    ? clipperLiveFrames[activeStage3Item.id]
    : undefined;
  const showingStage3MaskedSnap = Boolean(
    activeStage3LiveSnap?.dataUrl && !stage3UseRawVideo
  );

  const handleSelectStage3Item = useCallback(
    (itemId: string, overrideList?: typeof stage3Items) => {
      const list = overrideList || stage3Items;
      setThumbTargetId(itemId);
      const found = list.find((i) => i.id === itemId);

      // Keep Stage 2 active clip in sync when selecting a production clip
      if (found?.kind === "local") {
        setActiveClipperItemId(itemId);
        // Sync per-video WYSIWYG text overlay config
        const savedOverlay = perVideoTextOverlays[itemId];
        if (savedOverlay) {
          setTextOverlayConfig(savedOverlay);
        } else {
          const isAlreadyBurned =
            found.id.includes("final_") ||
            found.id.includes("dharma_16x9_") ||
            /^clipper_Clip_\d+/i.test(found.id);
          const initialOverlay = createDefaultVideoTextOverlayConfig(found.title);
          if (isAlreadyBurned) initialOverlay.enabled = false;
          setTextOverlayConfig(initialOverlay);
        }
      }

      const saved = perVideoThumbConfigs[itemId];
      if (saved) {
        setThumbConfig((prev) => ({ ...prev, ...saved }));
        return;
      }

      if (found) {
        const lines = extractShortDharmaHookLines(found.title);
        setThumbConfig((prev) => ({
          ...prev,
          headline: lines.line1,
          subheadline: lines.line2,
        }));

        // Auto-capture real frame from this local clip so optional Thumbnail matches THIS exact clip!
        if (found.kind === "local" && found.streamUrl) {
          captureVideoFrameToDataUrl(found.streamUrl, 0.25)
            .then((rawFrameUrl) => {
              setThumbConfig((prev) => ({
                ...prev,
                backgroundDataUrl: rawFrameUrl,
              }));
              setPerVideoThumbConfigs((store) => ({
                ...store,
                [itemId]: {
                  ...(store[itemId] || {}),
                  headline: lines.line1,
                  subheadline: lines.line2,
                  backgroundDataUrl: rawFrameUrl,
                },
              }));
            })
            .catch(() => {});
        }
      }
    },
    [perVideoThumbConfigs, perVideoTextOverlays, stage3Items]
  );

  // Clean helper to enter Stage 3 while staying 100% synced with Stage 2's active clip & live masked canvas!
  const enterStage3Synced = useCallback(
    (preferredClipId?: string) => {
      // Refresh local downloads & Clipper Pro output_clips in background
      fetchLocalPipelineAssets();
      const hasProd = stage3ProductionItems.length > 0;
      const targetTab: "production" | "channel" = hasProd ? "production" : "channel";
      setStage3SourceTab(targetTab);
      setStage3Tab(targetTab === "production" ? "overlay" : "thumbnail");
      const list = targetTab === "production" ? stage3ProductionItems : stage3ChannelItems;
      const targetId =
        preferredClipId ||
        (targetTab === "production" && activeClipperItemId
          ? activeClipperItemId
          : list[0]?.id);
      if (targetId) {
        handleSelectStage3Item(targetId, list);
      }
      // Capture instant 0.05s live 16:9 canvas snapshot (Mask + Track 2 image + Monk) from Stage 2 BEFORE hiding iframe!
      if (targetTab === "production" && targetId) {
        requestClipperLiveFrame(targetId).finally(() => {
          setActiveStage(3);
        });
      } else {
        setActiveStage(3);
      }
    },
    [
      fetchLocalPipelineAssets,
      requestClipperLiveFrame,
      stage3ProductionItems,
      stage3ChannelItems,
      activeClipperItemId,
      handleSelectStage3Item,
      setActiveStage,
    ]
  );

  const conflicts = useMemo(() => {
    return detectScheduleConflicts(videos, changes);
  }, [videos, changes]);

  const modifiedVideos = useMemo(() => {
    return effectiveVideos.filter((v) => v.isModified);
  }, [effectiveVideos]);

  const stats = useMemo(() => {
    const unscheduled = effectiveVideos.filter(
      (v) => v.privacyStatus === "private" && !v.publishAt
    ).length;
    const scheduled = effectiveVideos.filter((v) => Boolean(v.publishAt)).length;
    return {
      total: effectiveVideos.length,
      unscheduled,
      scheduled,
      modified: modifiedVideos.length,
      conflictCount: Object.keys(conflicts).length,
    };
  }, [effectiveVideos, modifiedVideos.length, conflicts]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return effectiveVideos.filter((video) => {
      if (
        filterTab === "unscheduled" &&
        !(video.privacyStatus === "private" && !video.publishAt)
      )
        return false;
      if (filterTab === "scheduled" && !video.publishAt) return false;
      if (filterTab === "modified" && !video.isModified) return false;
      if (filterTab === "shorts" && !video.isShort) return false;
      if (filterTab === "longform" && video.isShort) return false;
      if (filterTab === "unlisted" && video.privacyStatus !== "unlisted")
        return false;
      if (filterTab === "public" && video.privacyStatus !== "public") return false;

      if (!q) return true;
      return (
        video.title.toLowerCase().includes(q) ||
        video.description.toLowerCase().includes(q) ||
        video.id.toLowerCase().includes(q) ||
        video.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [effectiveVideos, filterTab, searchQuery]);

  const handleDateChange = (id: string, localDateStr: string) => {
    if (!localDateStr) {
      mutateVideoChange(id, { publishAt: null, privacyStatus: "private" });
    } else {
      const iso = localDatetimeToIso(localDateStr);
      if (iso) {
        mutateVideoChange(id, { publishAt: iso, privacyStatus: "private" });
      }
    }
  };

  // Apply Post Mode (Draft / Public / Unlisted / Smart Auto-Schedule) to all selected Local & YouTube items
  const handleApplyPostModeToSelection = () => {
    const totalCount = selectedLocalIds.length + checkedIds.length;
    if (totalCount === 0) {
      addToast("error", "សូមជ្រើសរើសវីដេអូយ៉ាងតិច ១ ជាមុនសិន។");
      return;
    }

    const parsedSlots = dailySlotsInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const rawGeneratedDates =
      postMode === "schedule"
        ? generateScheduleDates(totalCount, {
          ...autoConfig,
          dailySlots: parsedSlots,
        })
        : [];

    // Smart Cross-Channel Stagger: automatically shift schedule slots away from other Chrome Profiles' scheduled publish times
    const otherProfileTimestamps = (studioBrowser.safetyGuards?.otherScheduledTimes || [])
      .map((iso) => new Date(iso).getTime())
      .filter((t) => !isNaN(t));
    let staggeredCount = 0;
    const generatedDates =
      postMode === "schedule" &&
      staggerCrossChannelSchedule &&
      otherProfileTimestamps.length > 0
        ? rawGeneratedDates.map((iso, idx) => {
            let ts = new Date(iso).getTime();
            const minGapMs = 35 * 60 * 1000;
            const humanOffsetMinutes = 43 + ((idx * 17) % 31); // 43..73 min natural non-round offset
            let safetyLoops = 0;
            while (
              safetyLoops < 6 &&
              otherProfileTimestamps.some((otherTs) => Math.abs(ts - otherTs) < minGapMs)
            ) {
              ts += humanOffsetMinutes * 60 * 1000;
              safetyLoops += 1;
            }
            if (safetyLoops > 0) staggeredCount += 1;
            return new Date(ts).toISOString();
          })
        : rawGeneratedDates;

    let dateCursor = 0;

    // 1. Update selected local queue items
    for (const localId of selectedLocalIds) {
      if (postMode === "schedule") {
        mutateLocalQueueItem(localId, {
          privacyStatus: "private",
          publishAt: generatedDates[dateCursor++],
        });
      } else if (postMode === "public") {
        mutateLocalQueueItem(localId, {
          privacyStatus: "public",
          publishAt: undefined,
        });
      } else if (postMode === "unlisted") {
        mutateLocalQueueItem(localId, {
          privacyStatus: "unlisted",
          publishAt: undefined,
        });
      } else {
        mutateLocalQueueItem(localId, {
          privacyStatus: "private",
          publishAt: undefined,
        });
      }
    }

    // 2. Update selected YouTube channel videos
    const selectedSet = new Set(checkedIds);
    const orderedYt = sortVideosForSchedule(
      videos.filter((v) => selectedSet.has(v.id)),
      autoConfig.sortOrder
    );

    setChanges((prev) => {
      const next = { ...prev };
      for (const video of orderedYt) {
        if (postMode === "schedule") {
          next[video.id] = {
            ...(next[video.id] || {}),
            publishAt: generatedDates[dateCursor++],
            privacyStatus: "private",
          };
        } else if (postMode === "public") {
          next[video.id] = {
            ...(next[video.id] || {}),
            publishAt: null,
            privacyStatus: "public",
          };
        } else if (postMode === "unlisted") {
          next[video.id] = {
            ...(next[video.id] || {}),
            publishAt: null,
            privacyStatus: "unlisted",
          };
        } else {
          next[video.id] = {
            ...(next[video.id] || {}),
            publishAt: null,
            privacyStatus: "private",
          };
        }
      }
      return next;
    });

    addToast(
      "success",
      staggeredCount > 0
        ? `បានកំណត់ម៉ោងផុស (${postMode.toUpperCase()}) លើវីដេអូ ${totalCount} ហើយបានរំកិលម៉ោង ${staggeredCount} កុំឱ្យជាន់ឆានែលផ្សេង!`
        : `បានកំណត់ទម្រង់ផុស (${postMode.toUpperCase()}) លើវីដេអូ ${totalCount} រួចរាល់!`
    );
  };

  const appendStage4Log = useCallback(
    (
      level: Stage4LiveLogEntry["level"],
      step: string,
      message: string,
      customTime?: string
    ) => {
      stage4LogSeq += 1;
      const entry: Stage4LiveLogEntry = {
        id: stage4LogSeq,
        time: customTime || formatClockTimeNow(),
        level,
        step,
        message,
      };
      setStage4LiveLogs((prev) => [...prev.slice(-150), entry]);
      setTimeout(() => {
        const el = stage4LogContainerRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      }, 20);
    },
    []
  );

  const handleCloseStudioChrome = useCallback(async () => {
    setStudioBrowserLoading(true);
    try {
      const res = await fetch("/api/youtube/studio-browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close", profileId: activeChromeProfileId }),
      });
      const data = (await res.json()) as StudioBrowserStatusState;
      applyStudioBrowserPayload(data);
      addToast("success", "💤 បានបិទផ្ទាំង Chrome រួចរាល់ដើម្បីសន្សំ RAM! ពេលបងចុច Post វានឹងរត់ស្ងាត់ៗដោយស្វ័យប្រវត្តិ។");
    } catch {
      addToast("error", "មិនអាចបិទ Chrome បានទេ");
    } finally {
      setStudioBrowserLoading(false);
    }
  }, [activeChromeProfileId, applyStudioBrowserPayload, addToast]);

  // Stage 4 Primary Action: Export (if pending Mask/Text) -> Silent/Visible Chrome Upload (or API) -> Auto-Delete Temp File -> Auto-Close Chrome!
  const handleUploadLocalQueueToYouTube = async () => {
    const itemsToUpload = localQueue.filter((i) =>
      selectedLocalIds.includes(i.id)
    );
    if (itemsToUpload.length === 0) {
      addToast("error", "សូមធីកជ្រើសរើសវីដេអូក្នុងតារាងត្រៀមបង្ហោះជាមុនសិន។");
      return;
    }

    // Check live Chrome Studio state OR saved logged-in Chrome Profile (allows 1-click Silent Background Post even when Chrome is closed!)
    let liveStudioStatus: StudioBrowserStatusState = studioBrowser;
    const checked = await refreshStudioBrowserStatus(false);
    if (checked) liveStudioStatus = checked;

    const selectedProf = liveStudioStatus.profiles.find(
      (p) => p.id === (liveStudioStatus.profileId || activeChromeProfileId)
    );
    const hasSavedChromeChannel = Boolean(
      liveStudioStatus.loggedIn || selectedProf?.channelId || selectedProf?.channelName
    );
    const effectiveSilentMode = silentBackgroundChrome && !studioPauseBeforePublish;
    const useChromeStudio =
      liveStudioStatus.loggedIn || (effectiveSilentMode && hasSavedChromeChannel);

    if (studioBrowserMode && !useChromeStudio && !session && !isDemoMode) {
      addToast(
        "error",
        "សូម Login គណនី YouTube Studio ក្នុងផ្ទាំង Chrome លើកដំបូងសិន! កំពុងបើកផ្ទាំង Chrome ជូនបង..."
      );
      await handleOpenStudioChrome();
      return;
    }

    setIsSubmitting(true);
    setStage4ExportStatus("");
    setStage4LastError("");
    setStage4LiveLogs([]);
    appendStage4Log(
      "step",
      "INIT",
      `🚀 ចាប់ផ្ដើមដំណើរការ Export & Post សរុប ${itemsToUpload.length} វីដេអូ (${
        useChromeStudio
          ? effectiveSilentMode
            ? `🤫 របៀបស្ងាត់ Background · ${selectedProf?.channelName || liveStudioStatus.channelName || liveStudioStatus.profileLabel}`
            : `🌐 Chrome Studio · ${liveStudioStatus.channelName || liveStudioStatus.profileLabel}`
          : isDemoMode
          ? "Demo Mode"
          : "YouTube API"
      })`
    );

    try {
      if (isDemoMode && !useChromeStudio) {
        const simulatedNewVideos: VideoItem[] = itemsToUpload.map((item) => ({
          id: `yt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          title: item.title,
          description: item.description,
          tags: item.tags,
          categoryId: "22",
          thumbnailUrl:
            (item.useCustomThumbnail ? item.thumbnailUrl : "") ||
            item.previewCompositeUrl ||
            item.thumbnailUrl ||
            "",
          publishedAt: new Date().toISOString(),
          publishAt: item.publishAt,
          privacyStatus: item.privacyStatus || "private",
          madeForKids: Boolean(item.madeForKids),
          durationSeconds: 55,
          durationFormatted: "0:55",
          isShort: false,
          viewCount: 0,
          likeCount: 0,
          commentCount: 0,
        }));

        const nextVideos = [...simulatedNewVideos, ...videos];
        setVideos(nextVideos);
        setLocalQueue((prev) =>
          prev.filter((i) => !selectedLocalIds.includes(i.id))
        );
        setSelectedLocalIds([]);
        try {
          localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(nextVideos));
        } catch {
          // ignore
        }
        appendStage4Log(
          "success",
          "FINISH",
          `✅ Demo Mode៖ បានបង្ហោះសាកល្បង ${itemsToUpload.length} វីដេអូ (ដើម្បីផុសពិត សូមភ្ជាប់ Chrome Profile ជាមុនសិន!)`
        );
        addToast(
          "success",
          `បានបង្ហោះសាកល្បង ${itemsToUpload.length} វីដេអូចូល "${activeChannel?.title}" (Demo Mode — ដើម្បីផុសចូលឆានែលពិត សូមចុច "🌐 បើក Chrome ភ្ជាប់ YouTube Studio")។`
        );
        return;
      }

      // Real YouTube Pipeline: 1) Single-Pass Temp Export (only for pending Mask/Text items) -> 2) Silent/Visible Upload -> 3) Auto-Delete Temp File -> 4) Auto-Close Chrome!
      const readyItems: LocalClipItem[] = [];
      const originalToReadyId = new Map<string, string>();
      for (let idx = 0; idx < itemsToUpload.length; idx++) {
        const item = itemsToUpload[idx];
        const needsExport = Boolean(
          item.pendingStage2Mask ||
            item.pendingTextOverlay?.enabled ||
            clipperLiveFrames[item.id]?.hasEdits
        );
        if (needsExport) {
          let lastLoggedMilestone = -1;
          appendStage4Log(
            "step",
            "EXPORT",
            `🎞️ [${idx + 1}/${itemsToUpload.length}] កំពុង Export វីដេអូ "${item.title}" (Mask + Track 2 + អក្សរ 1:1 · 2.5M Clean Metadata)...`
          );
          setStage4ExportStatus(
            `🚀 កំពុង Export វីដេអូ ${idx + 1}/${itemsToUpload.length} (Mask + អក្សរ 1:1 — 0%)...`
          );
          const exported = await exportSingleLocalItemForStage4(item, (pct) => {
            setStage4ExportStatus(
              `🚀 កំពុង Export វីដេអូ ${idx + 1}/${itemsToUpload.length} (Mask + អក្សរ 1:1 — ${pct}%)...`
            );
            const milestone = Math.floor(pct / 25) * 25;
            if (milestone > lastLoggedMilestone && milestone >= 25 && milestone < 100) {
              lastLoggedMilestone = milestone;
              appendStage4Log("info", "EXPORT", `⏳ FFmpeg Export វីដេអូ ${idx + 1}: ${pct}%...`);
            }
          });
          appendStage4Log(
            "success",
            "EXPORT",
            `✅ Export ចប់ស្អាត៖ ${exported.filename} (ត្រៀមបញ្ជូនចូល YouTube Studio)`
          );
          readyItems.push({ ...exported, isTempExport: true });
          originalToReadyId.set(exported.id, item.id);
        } else {
          appendStage4Log(
            "info",
            "EXPORT",
            `⚡ ឯកសារ "${item.filename}" មានរួចស្រាប់ — រំលងការ Export ➔ បញ្ជូន Upload ភ្លាម!`
          );
          readyItems.push(item);
          originalToReadyId.set(item.id, item.id);
        }
      }

      const payloadItems = readyItems.map((item) => ({
        id: item.id,
        filename: item.filename,
        source: item.source,
        title: item.title,
        description: item.description,
        tags: item.tags,
        privacyStatus: item.privacyStatus || "private",
        publishAt: item.publishAt || null,
        madeForKids: Boolean(item.madeForKids),
        uploadCustomThumbnail: Boolean(item.useCustomThumbnail),
        deleteFileAfterUpload:
          autoDeleteTempAfterUpload && Boolean(item.isTempExport),
        thumbnailDataUrl:
          item.useCustomThumbnail && item.thumbnailUrl?.startsWith("data:image/")
            ? item.thumbnailUrl
            : null,
        playlistName: enableStage4AutoBoost
          ? channelBoostStrategy.defaultPlaylistName || null
          : null,
        autoImportEndScreen:
          enableStage4AutoBoost && channelBoostStrategy.autoImportEndScreen,
        pinnedCommentText: enableStage4AutoBoost
          ? channelBoostStrategy.defaultPinnedComment || null
          : null,
      }));

      // PATH A: Silent Background or Visible Chrome YouTube Studio Automation with Real-Time NDJSON Live Log Stream
      if (useChromeStudio) {
        setStage4ExportStatus(
          effectiveSilentMode
            ? `🤫 កំពុងបង្ហោះស្ងាត់ៗនៅ Background ចូល "${
                selectedProf?.channelName || liveStudioStatus.channelName || "YouTube Studio"
              }" — តាមដានក្នុង Live Log ខាងក្រោម!`
            : `🤖 Chrome កំពុងបង្ហោះ ${readyItems.length} វីដេអូឡើងឆានែល "${
                liveStudioStatus.channelName || "YouTube Studio"
              }"...`
        );

        const batchDelayRangeSec: [number, number] =
          chromeBatchDelayPreset === "fast"
            ? [15, 35]
            : chromeBatchDelayPreset === "extra_safe"
            ? [120, 180]
            : [45, 90];

        const res = await fetch("/api/youtube/studio-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "upload",
            profileId: activeChromeProfileId,
            targetChannelId: selectedProf?.channelId || liveStudioStatus.channelId || null,
            pauseBeforePublish: studioPauseBeforePublish,
            silentBackground: effectiveSilentMode,
            stream: true,
            batchDelayRangeSec,
            items: payloadItems,
          }),
        });

        type StreamResultPayload = {
          channelName?: string | null;
          profileLabel?: string;
          results?: Array<{
            localId: string;
            status?: string;
            deletedTempFile?: boolean;
            note?: string;
          }>;
          errors?: Array<{ localId: string; title: string; error: string }>;
          error?: string;
        };

        let finalPayload: StreamResultPayload | null = null;
        let streamError: string | null = null;

        if (res.body && res.headers.get("content-type")?.includes("application/x-ndjson")) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let lineBuffer = "";

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            lineBuffer += decoder.decode(value, { stream: true });
            const lines = lineBuffer.split("\n");
            lineBuffer = lines.pop() || "";

            for (const rawLine of lines) {
              const trimmed = rawLine.trim();
              if (!trimmed) continue;
              try {
                const msg = JSON.parse(trimmed) as {
                  type?: string;
                  event?: {
                    time?: string;
                    level?: Stage4LiveLogEntry["level"];
                    step?: string;
                    message?: string;
                  };
                  error?: string;
                } & StreamResultPayload;

                if (msg.type === "log" && msg.event) {
                  appendStage4Log(
                    msg.event.level || "info",
                    msg.event.step || "STUDIO",
                    msg.event.message || "",
                    msg.event.time
                  );
                  if (msg.event.message) {
                    setStage4ExportStatus(msg.event.message);
                  }
                } else if (msg.type === "result") {
                  finalPayload = msg;
                } else if (msg.type === "error") {
                  streamError = msg.error || "Chrome Studio upload failed";
                }
              } catch {
                // ignore malformed chunk
              }
            }
          }
        } else {
          finalPayload = (await res.json()) as StreamResultPayload;
          if (!res.ok) {
            streamError = finalPayload?.error || "Chrome Studio upload failed";
          }
        }

        if (streamError) {
          throw new Error(streamError);
        }

        const data = finalPayload || { results: [], errors: [] };
        const resultRows = data.results || [];
        const cleanedCount = resultRows.filter((r) => r.deletedTempFile).length;
        const pausedItem = resultRows.find((r) => r.status === "ready_for_review");

        if (data.errors && data.errors.length > 0) {
          const errDetail = `បង្ហោះជោគជ័យ ${resultRows.length}, បរាជ័យ ${data.errors.length}: ${data.errors[0].error}`;
          setStage4LastError(errDetail);
          addToast("error", errDetail);
        } else if (pausedItem) {
          setStage4LastError("");
          addToast(
            "info",
            pausedItem.note ||
              "✋ Chrome បានបំពេញព័ត៌មានរួចរាល់ — សូមបងពិនិត្យ និងចុច Publish ផ្ទាល់លើផ្ទាំង Chrome!"
          );
        } else {
          setStage4LastError("");
          addToast(
            "success",
            cleanedCount > 0
              ? `✅ FINISH! បាន Export & បង្ហោះ ${resultRows.length} វីដេអូចូល "${
                  data.channelName || selectedProf?.channelName || "YouTube Studio"
                }" ជោគជ័យ + លុប File បណ្ដោះអាសន្ន ${cleanedCount} + បិទ Chrome សន្សំ RAM!`
              : `✅ FINISH! បានបង្ហោះ ${resultRows.length} វីដេអូចូល "${
                  data.channelName || selectedProf?.channelName || "YouTube Studio"
                }" ដោយជោគជ័យ!`
          );
        }

        const succeededIds = new Set<string>();
        for (const r of resultRows) {
          succeededIds.add(r.localId);
          const origId = originalToReadyId.get(r.localId);
          if (origId) succeededIds.add(origId);
        }
        if (succeededIds.size > 0) {
          setLocalQueue((prev) => prev.filter((i) => !succeededIds.has(i.id)));
          setSelectedLocalIds((prev) => prev.filter((id) => !succeededIds.has(id)));
        }
        await fetchLocalPipelineAssets();
        await refreshStudioBrowserStatus(false, false);
        return;
      }

      // PATH B: Official YouTube Data API v3 Upload
      setStage4ExportStatus(
        `📤 កំពុង Upload ${readyItems.length} វីដេអូឡើងឆានែល YouTube តាម API...`
      );

      const res = await fetch("/api/youtube/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId: selectedChannelId,
          items: payloadItems,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");

      const cleanedCount = (data.results || []).filter(
        (r: { deletedTempFile?: boolean }) => r.deletedTempFile
      ).length;

      if (data.errors && data.errors.length > 0) {
        addToast(
          "error",
          `បង្ហោះជោគជ័យ ${data.results?.length || 0}, បរាជ័យ ${data.errors.length}: ${
            data.errors[0].error
          }`
        );
      } else {
        addToast(
          "success",
          cleanedCount > 0
            ? `✅ បាន Export & បង្ហោះ ${readyItems.length} វីដេអូចូល YouTube ជោគជ័យ ហើយបានលុបឯកសារ Export បណ្ដោះអាសន្ន ${cleanedCount} ចេញពី Drive PC ស្អាត!`
            : `✅ បានបង្ហោះវីដេអូ ${readyItems.length} ចូលឆានែល YouTube ដោយជោគជ័យ!`
        );
      }

      const uploadedIds = new Set<string>();
      for (const r of (data.results || []) as Array<{ localId: string }>) {
        uploadedIds.add(r.localId);
        const origId = originalToReadyId.get(r.localId);
        if (origId) uploadedIds.add(origId);
      }
      setLocalQueue((prev) => prev.filter((i) => !uploadedIds.has(i.id)));
      setSelectedLocalIds((prev) => prev.filter((id) => !uploadedIds.has(id)));
      await fetchLocalPipelineAssets();
      await fetchVaultAndChannelVideos(selectedChannelId);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Upload error";
      setStage4LastError(errMsg);
      appendStage4Log("error", "FAILED", `❌ បរាជ័យ៖ ${errMsg}`);
      addToast("error", errMsg);
    } finally {
      setIsSubmitting(false);
      setSinglePassProgress(0);
      setStage4ExportStatus("");
    }
  };

  // Save updates on existing YouTube videos (`videos.update`)
  const handleSaveYouTubeChanges = async () => {
    if (modifiedVideos.length === 0) return;

    const pastConflicts = modifiedVideos.filter(
      (v) => conflicts[v.id]?.type === "past_date"
    );
    if (pastConflicts.length > 0) {
      addToast(
        "error",
        `មានវីដេអូ ${pastConflicts.length} កំណត់ម៉ោងក្នុងអតីតកាល សូមកែម៉ោងឱ្យទៅអនាគតសិន។`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      if (isDemoMode) {
        const updatedVideos: VideoItem[] = effectiveVideos.map((eff) => ({
          ...eff,
        }));
        setVideos(updatedVideos);
        setChanges({});
        try {
          localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(updatedVideos));
        } catch {
          // ignore
        }
        addToast(
          "success",
          `បានរក្សាទុកការកែប្រែវីដេអូ ${modifiedVideos.length} ទៅក្នុងឆានែល "${activeChannel?.title}" (Demo Mode)!`
        );
        return;
      }

      const payload = modifiedVideos.map((eff) => {
        const orig = videos.find((v) => v.id === eff.id)!;
        const metadataChanged =
          eff.title !== orig.title ||
          eff.description !== orig.description ||
          eff.tags.join(",") !== orig.tags.join(",");

        return {
          id: eff.id,
          publishAt: eff.publishAt || null,
          privacyStatus: eff.privacyStatus,
          madeForKids: eff.madeForKids,
          categoryId: eff.categoryId,
          ...(metadataChanged
            ? {
              title: eff.title,
              description: eff.description,
              tags: eff.tags,
            }
            : {}),
        };
      });

      const res = await fetch("/api/youtube/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId: selectedChannelId,
          videos: payload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update videos");

      if (data.errors && data.errors.length > 0) {
        addToast(
          "error",
          `ជោគជ័យ ${data.results?.length || 0}, បរាជ័យ ${data.errors.length}: ${data.errors[0].error
          }`
        );
      } else {
        addToast(
          "success",
          `បានរក្សាទុកការកំណត់ម៉ោង និង Metadata លើវីដេអូ ${payload.length} ទៅកាន់ YouTube ជោគជ័យ!`
        );
      }

      setChanges({});
      await fetchVaultAndChannelVideos(selectedChannelId);
    } catch (err: unknown) {
      addToast("error", err instanceof Error ? err.message : "Save error");
    } finally {
      setIsSubmitting(false);
    }
  };

  // CSV Export & Import
  const handleDownloadCsv = () => {
    const csv = exportVideosToCsv(videos, changes);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `youtube-schedule-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    addToast("success", "បានទាញយកឯកសារ CSV រួចរាល់។");
  };

  const handleImportCsv = () => {
    if (!csvImportText.trim()) return;
    const imported = parseCsvScheduleImport(csvImportText);
    const matchedIds = Object.keys(imported).filter((id) =>
      videos.some((v) => v.id === id)
    );
    if (matchedIds.length === 0) {
      addToast("error", "រកមិនឃើញ Video ID ដែលត្រូវគ្នាក្នុង CSV ទេ។");
      return;
    }
    setChanges((prev) => {
      const next = { ...prev };
      for (const id of matchedIds) {
        next[id] = { ...(next[id] || {}), ...imported[id] };
      }
      return next;
    });
    setCsvImportText("");
    addToast("success", `បាននាំចូលកាលវិភាគសម្រាប់វីដេអូ ${matchedIds.length}!`);
  };

  const calendarDays = useMemo(() => {
    const scheduled = effectiveVideos
      .filter((v) => Boolean(v.publishAt))
      .sort(
        (a, b) =>
          new Date(a.publishAt!).getTime() - new Date(b.publishAt!).getTime()
      );
    const groups = new Map<string, Array<VideoItem & { isModified: boolean }>>();
    for (const video of scheduled) {
      const localStr = isoToLocalDatetime(video.publishAt);
      const dayKey = localStr ? localStr.slice(0, 10) : "Unknown Date";
      const list = groups.get(dayKey) || [];
      list.push(video);
      groups.set(dayKey, list);
    }
    return Array.from(groups.entries());
  }, [effectiveVideos]);

  const editingVideo = useMemo(() => {
    if (!editingVideoId) return null;
    return effectiveVideos.find((v) => v.id === editingVideoId) || null;
  }, [editingVideoId, effectiveVideos]);

  if (status === "loading" && !isDemoMode) {
    return (
      <div
        className="container"
        style={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          height: "100vh",
        }}
      >
        <div className="glass-card" style={{ padding: "2rem 3rem", textAlign: "center" }}>
          <p style={{ fontSize: "1.1rem", fontWeight: 600 }}>
            កំពុងបើកដំណើរការ YouTube 4-Stage Production Studio...
          </p>
        </div>
      </div>
    );
  }

  // In-App Google OAuth Real YouTube Channel Setup Modal (accessible from Login, Top Bar, and Stage 4)
  const oauthSetupModal = showOAuthSetupModal ? (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(5, 8, 15, 0.82)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
        zIndex: 1200,
        fontFamily:
          'var(--font-kantumruy), var(--font-inter), "Kantumruy Pro", system-ui, sans-serif',
      }}
      onClick={() => !savingOAuthConfig && setShowOAuthSetupModal(false)}
    >
      <div
        className="glass-panel animate-fade-in"
        style={{
          maxWidth: "560px",
          width: "100%",
          maxHeight: "90vh",
          overflowY: "auto",
          padding: "24px",
          background: "#0f1420",
          border: "1px solid rgba(99, 102, 241, 0.45)",
          display: "flex",
          flexDirection: "column",
          gap: "14px",
          textAlign: "left",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px" }}>
          <h3 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#f8fafc" }}>
            🔗 ភ្ជាប់ឆានែល YouTube ពិត (Google OAuth Setup)
          </h3>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => setShowOAuthSetupModal(false)}
            disabled={savingOAuthConfig}
          >
            ✕ បិទ
          </button>
        </div>

        <div
          style={{
            padding: "10px 12px",
            borderRadius: "10px",
            fontSize: "0.82rem",
            background: oauthConfigured
              ? "rgba(16, 185, 129, 0.14)"
              : "rgba(245, 158, 11, 0.12)",
            border: oauthConfigured
              ? "1px solid rgba(16, 185, 129, 0.4)"
              : "1px solid rgba(245, 158, 11, 0.4)",
            color: oauthConfigured ? "#6ee7b7" : "#fcd34d",
          }}
        >
          {oauthConfigured
            ? `✅ បានរក្សាទុក Google OAuth Keys រួចហើយ (${maskedClientId}) — បងអាចចុចចូលគណនី Google YouTube ភ្លាម ឬប្ដូរ Keys ថ្មីខាងក្រោម។`
            : "⚠️ មិនទាន់បានដាក់ Google Client ID និង Client Secret ទេ។ សូមបំពេញខាងក្រោមម្ដងគត់ ដើម្បីភ្ជាប់ឆានែល YouTube ពិតប្រាកដ!"}
        </div>

        <div
          style={{
            padding: "12px",
            borderRadius: "10px",
            background: "rgba(15, 23, 42, 0.75)",
            border: "1px solid rgba(148, 163, 184, 0.2)",
            fontSize: "0.8rem",
            color: "#cbd5e1",
            display: "flex",
            flexDirection: "column",
            gap: "6px",
          }}
        >
          <div style={{ fontWeight: 700, color: "#93c5fd" }}>
            📋 របៀបយក Keys ពី Google Cloud Console (ឥតគិតថ្លៃ ២ នាទី)៖
          </div>
          <div>1. បើក <strong>YouTube Data API v3</strong> ក្នុង Library</div>
          <div>2. ក្នុង <strong>OAuth consent screen / Audience</strong> ➔ បន្ថែម Gmail ឆានែល YouTube របស់បងជា <strong>Test user</strong></div>
          <div>3. បង្កើត <strong>OAuth Client ID (Web application)</strong> ដោយដាក់ Redirect URI នេះ៖</div>
          <div style={{ display: "flex", gap: "6px", alignItems: "center", marginTop: "2px" }}>
            <code
              style={{
                flex: 1,
                padding: "6px 8px",
                borderRadius: "6px",
                background: "#020617",
                color: "#34d399",
                fontSize: "0.76rem",
                overflowX: "auto",
              }}
            >
              http://localhost:3005/api/auth/callback/google
            </code>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => {
                navigator.clipboard
                  ?.writeText("http://localhost:3005/api/auth/callback/google")
                  .then(() => addToast("success", "បានចម្លង Redirect URI!"))
                  .catch(() => {});
              }}
            >
              📋 ចម្លង
            </button>
          </div>
          <div style={{ marginTop: "4px" }}>
            <a
              href="https://console.cloud.google.com/apis/credentials"
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm btn-secondary"
              style={{ display: "inline-flex" }}
            >
              ↗ បើក Google Cloud Console
            </a>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: "0.8rem",
                fontWeight: 600,
                color: "#cbd5e1",
                marginBottom: "5px",
              }}
            >
              <span>Google Client ID</span>
            </div>
            <input
              type="text"
              className="input-field"
              placeholder="ឧ. 1234567890-xxxxx.apps.googleusercontent.com"
              value={oauthClientIdInput}
              onChange={(e) => setOauthClientIdInput(e.target.value)}
            />
          </div>

          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: "0.8rem",
                fontWeight: 600,
                color: "#cbd5e1",
                marginBottom: "5px",
              }}
            >
              <span>Google Client Secret</span>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                style={{ padding: "2px 8px", fontSize: "0.7rem" }}
                onClick={() => setShowOAuthSecret((p) => !p)}
              >
                {showOAuthSecret ? "🙈 លាក់" : "👁️ មើល"}
              </button>
            </div>
            <input
              type={showOAuthSecret ? "text" : "password"}
              className="input-field"
              placeholder="ឧ. GOCSPX-xxxxxxxxxxxxxxxx"
              value={oauthClientSecretInput}
              onChange={(e) => setOauthClientSecretInput(e.target.value)}
            />
          </div>
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "4px" }}>
          {oauthConfigured && !oauthClientIdInput.trim() && (
            <button
              type="button"
              className="btn btn-success"
              style={{ flex: 1 }}
              onClick={() => {
                setShowOAuthSetupModal(false);
                setIsDemoMode(false);
                signIn(
                  "google",
                  { callbackUrl: "http://localhost:3005" },
                  { prompt: "select_account consent" }
                );
              }}
            >
              🔗 ចូលគណនី Google YouTube ឥឡូវនេះ
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            style={{ flex: 1 }}
            onClick={() => handleSaveOAuthCredentials(false)}
            disabled={savingOAuthConfig || !oauthClientIdInput.trim() || !oauthClientSecretInput.trim()}
          >
            💾 រក្សាទុក Keys សិន
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1.3 }}
            onClick={() => handleSaveOAuthCredentials(true)}
            disabled={savingOAuthConfig || !oauthClientIdInput.trim() || !oauthClientSecretInput.trim()}
          >
            {savingOAuthConfig
              ? "⏳ កំពុងរក្សាទុក..."
              : "🚀 រក្សាទុក & ភ្ជាប់ YouTube ភ្លាម"}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  // Multi-Profile Chrome Studio Manager Modal (1 YouTube Channel / Gmail = 1 Isolated Chrome Profile Folder & Port)
  const chromeProfilesModal = showChromeProfilesModal ? (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(5, 8, 15, 0.82)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
        zIndex: 1210,
        fontFamily:
          'var(--font-kantumruy), var(--font-inter), "Kantumruy Pro", system-ui, sans-serif',
      }}
      onClick={() => !creatingChromeProfile && setShowChromeProfilesModal(false)}
    >
      <div
        className="glass-panel animate-fade-in"
        style={{
          maxWidth: "620px",
          width: "100%",
          maxHeight: "90vh",
          overflowY: "auto",
          padding: "24px",
          background: "#0f1420",
          border: "1px solid rgba(16, 185, 129, 0.45)",
          display: "flex",
          flexDirection: "column",
          gap: "14px",
          textAlign: "left",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px" }}>
          <h3 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#f8fafc" }}>
            🧩 គ្រប់គ្រងឆានែល (Multi-Gmail Profiles & Brand Channels)
          </h3>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => setShowChromeProfilesModal(false)}
          >
            ✕ បិទ
          </button>
        </div>

        <div
          style={{
            padding: "10px 12px",
            borderRadius: "10px",
            fontSize: "0.8rem",
            background: "rgba(16, 185, 129, 0.12)",
            border: "1px solid rgba(16, 185, 129, 0.35)",
            color: "#a7f3d0",
            lineHeight: 1.5,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "6px" }}>
            <span>
              🌐 <strong>IP ម៉ាស៊ីនបច្ចុប្បន្ន៖</strong>{" "}
              <code style={{ padding: "2px 6px", borderRadius: "5px", background: "rgba(2, 6, 23, 0.6)", color: "#6ee7b7" }}>
                {studioBrowser.safetyGuards?.currentPublicIp || "កំពុងពិនិត្យ..."}
              </code>
            </span>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              disabled={checkingPublicIp}
              onClick={handleCheckPublicIp}
            >
              {checkingPublicIp ? "⏳ កំពុងពិនិត្យ..." : "↻ ពិនិត្យ IP ថ្មី (ក្រោយប្ដូរ 4G)"}
            </button>
          </div>
          <strong>🤫 លំហូរស៊ីគ្នា ១០០% (Login ម្ដងដំបូង ➔ Post BG ជារៀងរហូត)៖</strong>
          <br />
          • <strong>Gmail ផ្សេងគ្នា</strong> ➔ បង្កើត Profile ដាច់ដោយឡែក (១ Gmail = ១ Folder & Port) Login តែ ១ ដងគត់ រួចបិទ Chrome សល់ 0 MB RAM!
          <br />
          • <strong>Brand Channels (ក្នុង Gmail ដដែល)</strong> ➔ ចុច <strong>+ Brand</strong> លើ Profile នោះ ដើម្បីរើសផុសស្ងាត់ៗត្រង់ទៅឆានែលរងណាក៏បាន!
          <label
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
              marginTop: "8px",
              paddingTop: "8px",
              borderTop: "1px solid rgba(16, 185, 129, 0.25)",
              color: "#6ee7b7",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <span>💤 បិទ Chrome ស្វ័យប្រវត្តិភ្លាមពេល Login ឆានែលថ្មីចប់ (សន្សំ RAM 0 MB ត្រៀម Post BG)</span>
            <input
              type="checkbox"
              checked={autoCloseChromeAfterLogin}
              onChange={(e) => setAutoCloseChromeAfterLogin(e.target.checked)}
            />
          </label>
          <div style={{ color: "#fde68a", marginTop: "6px", fontSize: "0.75rem" }}>
            💡 បើក App តាម Icon <strong>YouTube Studio Pro</strong> លើ Desktop ដើម្បីឱ្យរាល់ពេលចុច <strong>🔑 Login លើកដំបូង</strong> ផ្ទាំង Chrome លោតឡើងលើអេក្រង់ភ្លាមៗ (1 Browser = 1 Channel · មិនបាច់ចូល Explorer!)
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {(studioBrowser.profiles || []).map((prof) => {
            const isSelected = prof.id === activeChromeProfileId;
            const isEditingProxy = editingProxyProfileId === prof.id;
            const isAddingBrand = addingBrandProfileId === prof.id;
            const uploadedCount = prof.uploadHistory?.length || 0;
            const isReadyBg = Boolean(prof.channelId);
            const brandList = prof.brandChannels || [];
            return (
              <div
                key={prof.id}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                  padding: "12px",
                  borderRadius: "12px",
                  background: isSelected
                    ? "rgba(16, 185, 129, 0.14)"
                    : "rgba(15, 23, 42, 0.75)",
                  border: isSelected
                    ? "1px solid rgba(16, 185, 129, 0.65)"
                    : "1px solid rgba(148, 163, 184, 0.2)",
                }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
                  <div style={{ minWidth: "200px", flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", fontWeight: 700, fontSize: "0.9rem", color: "#f8fafc" }}>
                      <span>{prof.browserRunning ? "🟢" : isReadyBg ? "🤫" : "🔑"} {prof.label}</span>
                      <span style={{ fontSize: "0.72rem", color: "#94a3b8", fontWeight: 500 }}>
                        (Port {prof.port})
                      </span>
                      <span
                        style={{
                          fontSize: "0.68rem",
                          padding: "2px 7px",
                          borderRadius: "999px",
                          background: prof.browserRunning
                            ? "rgba(16, 185, 129, 0.22)"
                            : isReadyBg
                            ? "rgba(52, 211, 153, 0.16)"
                            : "rgba(245, 158, 11, 0.2)",
                          color: prof.browserRunning || isReadyBg ? "#6ee7b7" : "#fde68a",
                          border: prof.browserRunning || isReadyBg
                            ? "1px solid rgba(52, 211, 153, 0.4)"
                            : "1px solid rgba(245, 158, 11, 0.45)",
                        }}
                      >
                        {prof.browserRunning
                          ? "Chrome កំពុងបើក"
                          : isReadyBg
                          ? "រួចរាល់ Post BG · 0 MB RAM"
                          : "ត្រូវ Login លើកដំបូង"}
                      </span>
                    </div>
                    <div style={{ fontSize: "0.78rem", color: prof.channelName ? "#6ee7b7" : "#fde68a", marginTop: "2px" }}>
                      {prof.channelName
                        ? `ឆានែលកំពុងរើស៖ ${prof.channelName}`
                        : "មិនទាន់ Login ឆានែល YouTube ទេ (Login តែ ១ ដងគត់)"}
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "#94a3b8", marginTop: "3px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <span>
                        {prof.proxyDisplayServer || prof.proxyServer
                          ? `🔒 Proxy: ${prof.proxyDisplayServer || prof.proxyServer}`
                          : "🌐 IP Wi-Fi ម៉ាស៊ីន"}
                      </span>
                      {prof.proxyRotateUrl && <span>· 🔄 Auto-Rotate 4G</span>}
                      {brandList.length > 1 && <span>· 📺 {brandList.length} Brand Channels</span>}
                      {prof.lastUploadIp && <span>· IP ចុងក្រោយ: {prof.lastUploadIp}</span>}
                      {uploadedCount > 0 && <span>· បានផុស: {uploadedCount} វីដេអូ</span>}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    {!isSelected && (
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => handleSelectChromeProfile(prof.id)}
                      >
                        ✓ ជ្រើសប្រើ
                      </button>
                    )}
                    {isReadyBg && (
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => {
                          if (isAddingBrand) {
                            setAddingBrandProfileId(null);
                          } else {
                            setAddingBrandProfileId(prof.id);
                            setNewBrandChannelInput("");
                            setNewBrandChannelName("");
                          }
                        }}
                      >
                        + Brand
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => {
                        if (isEditingProxy) {
                          setEditingProxyProfileId(null);
                        } else {
                          setEditingProxyProfileId(prof.id);
                          setEditingProxyValue(prof.proxyServer || "");
                          setEditingProxyRotateValue(prof.proxyRotateUrl || "");
                        }
                      }}
                    >
                      🔧 Proxy
                    </button>
                    <button
                      type="button"
                      className={isReadyBg ? "btn btn-sm btn-secondary" : "btn btn-sm btn-success"}
                      disabled={studioBrowserLoading}
                      onClick={() => {
                        setShowChromeProfilesModal(false);
                        handleOpenStudioChrome(prof.id, { trackAutoClose: !isReadyBg });
                      }}
                    >
                      {prof.browserRunning
                        ? "🌐 មើល Chrome"
                        : isReadyBg
                        ? "🔑 Login ឡើងវិញ"
                        : "🔑 Login លើកដំបូង"}
                    </button>
                    {(studioBrowser.profiles || []).length > 1 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        title="ដក Profile នេះចេញពីបញ្ជី"
                        onClick={() => handleDeleteChromeProfile(prof.id)}
                      >
                        🗑
                      </button>
                    )}
                  </div>
                </div>

                {/* Brand Channels Chips under this Gmail Profile */}
                {brandList.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: "6px",
                      paddingTop: "6px",
                      borderTop: "1px solid rgba(148, 163, 184, 0.14)",
                    }}
                  >
                    <span style={{ fontSize: "0.72rem", color: "#94a3b8", fontWeight: 600 }}>
                      📺 ឆានែលក្នុង Gmail នេះ៖
                    </span>
                    {brandList.map((bc) => {
                      const isActiveBrand = isSelected && prof.channelId === bc.channelId;
                      return (
                        <span
                          key={bc.channelId}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px",
                            padding: "3px 8px",
                            borderRadius: "999px",
                            fontSize: "0.74rem",
                            fontWeight: 700,
                            background: isActiveBrand
                              ? "rgba(16, 185, 129, 0.25)"
                              : "rgba(30, 41, 59, 0.85)",
                            border: isActiveBrand
                              ? "1px solid rgba(52, 211, 153, 0.7)"
                              : "1px solid rgba(148, 163, 184, 0.25)",
                            color: isActiveBrand ? "#6ee7b7" : "#cbd5e1",
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectChromeProfile(prof.id, bc.channelId)}
                            style={{
                              background: "none",
                              border: "none",
                              color: "inherit",
                              font: "inherit",
                              cursor: "pointer",
                              padding: 0,
                            }}
                          >
                            {isActiveBrand ? "✓ " : ""}
                            {bc.channelName}
                          </button>
                          {brandList.length > 1 && (
                            <button
                              type="button"
                              title="ដក Brand Channel នេះ"
                              onClick={() => handleRemoveBrandChannel(prof.id, bc.channelId)}
                              style={{
                                background: "none",
                                border: "none",
                                color: "#fca5a5",
                                cursor: "pointer",
                                fontSize: "0.7rem",
                                padding: "0 2px",
                              }}
                            >
                              ✕
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Add Brand Channel Inline Panel */}
                {isAddingBrand && (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "8px",
                      padding: "10px",
                      borderRadius: "8px",
                      background: "rgba(2, 6, 23, 0.55)",
                      border: "1px solid rgba(99, 102, 241, 0.35)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "#c7d2fe" }}>
                        📺 បន្ថែម Brand Channel ក្នុង Gmail នេះ (២ វិធីងាយៗ)
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={studioBrowserLoading}
                        onClick={() => {
                          setShowChromeProfilesModal(false);
                          setAddingBrandProfileId(null);
                          handleOpenStudioChrome(prof.id, { openSwitchAccount: true });
                        }}
                      >
                        🔄 បើក YouTube Switcher ចាប់ស្វ័យប្រវត្តិ
                      </button>
                    </div>
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      <input
                        type="text"
                        className="input-field"
                        style={{ flex: 2, minWidth: "200px", fontSize: "0.78rem" }}
                        placeholder="ឬ Paste Link: https://studio.youtube.com/channel/UC... ឬ UC..."
                        value={newBrandChannelInput}
                        onChange={(e) => setNewBrandChannelInput(e.target.value)}
                      />
                      <input
                        type="text"
                        className="input-field"
                        style={{ flex: 1, minWidth: "130px", fontSize: "0.78rem" }}
                        placeholder="ឈ្មោះឆានែល (ជម្រើស)"
                        value={newBrandChannelName}
                        onChange={(e) => setNewBrandChannelName(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-success"
                        disabled={savingBrandChannel}
                        onClick={() => handleAddBrandChannel(prof.id)}
                      >
                        {savingBrandChannel ? "⏳..." : "💾 បន្ថែម"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setAddingBrandProfileId(null)}
                      >
                        បោះបង់
                      </button>
                    </div>
                  </div>
                )}

                {isEditingProxy && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingTop: "8px", borderTop: "1px solid rgba(148, 163, 184, 0.18)" }}>
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      <input
                        type="text"
                        className="input-field"
                        style={{ flex: 1, minWidth: "220px", fontSize: "0.78rem" }}
                        placeholder="ip:port, ip:port:user:pass, http://user:pass@ip:port ឬ socks5://ip:port (ទុកទទេ = IP Wi-Fi)"
                        value={editingProxyValue}
                        onChange={(e) => setEditingProxyValue(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        disabled={!editingProxyValue.trim() || testingProxyKey === `edit_${prof.id}`}
                        onClick={() =>
                          handleTestProxy({
                            proxyServer: editingProxyValue.trim(),
                            key: `edit_${prof.id}`,
                          })
                        }
                      >
                        {testingProxyKey === `edit_${prof.id}` ? "⏳ តេស្ត..." : "🧪 តេស្ត IP"}
                      </button>
                    </div>
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      <input
                        type="text"
                        className="input-field"
                        style={{ flex: 1, minWidth: "220px", fontSize: "0.76rem" }}
                        placeholder="4G Rotate IP Link (ជម្រើស — ទុកទទេបើប្រើ IP ថេរ)"
                        value={editingProxyRotateValue}
                        onChange={(e) => setEditingProxyRotateValue(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() =>
                          handleSaveProfileProxy(
                            prof.id,
                            editingProxyValue,
                            editingProxyRotateValue
                          )
                        }
                      >
                        💾 រក្សាទុក Proxy
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setEditingProxyProfileId(null)}
                      >
                        បោះបង់
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Auto Proxy Pool Manager (1 Channel = 1 Dedicated Fixed IP + Real Proxy Health Test) */}
        <div
          style={{
            padding: "10px 12px",
            borderRadius: "10px",
            background: "rgba(30, 41, 59, 0.55)",
            border: "1px solid rgba(99, 102, 241, 0.35)",
            display: "flex",
            flexDirection: "column",
            gap: "8px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "#c7d2fe" }}>
              🔒 Auto Proxy Pool ({(studioBrowser.proxyPool || []).length} Proxy · ទំនេរ{" "}
              {(studioBrowser.proxyPool || []).filter((p) => !p.assignedProfileId).length})
            </div>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {(studioBrowser.proxyPool || []).some((p) => !p.assignedProfileId) && (
                <button
                  type="button"
                  className="btn btn-sm btn-success"
                  onClick={handleAutoAssignProxies}
                >
                  ⚡ ចែក Proxy ស្វ័យប្រវត្តិ (1 ឆានែល = 1 IP)
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => setShowProxyPoolPanel((prev) => !prev)}
              >
                {showProxyPoolPanel ? "▲ បង្រួម" : "▼ គ្រប់គ្រង / បញ្ចូល Proxy"}
              </button>
            </div>
          </div>

          {showProxyPoolPanel && (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingTop: "6px", borderTop: "1px solid rgba(148, 163, 184, 0.16)" }}>
              <div style={{ fontSize: "0.74rem", color: "#cbd5e1", lineHeight: 1.5 }}>
                Paste បញ្ជី Proxy ផ្ទាល់ខ្លួនរបស់បង (១ ជួរ = ១ Proxy)៖ គាំទ្រ <code>ip:port</code>,{" "}
                <code>ip:port:user:pass</code>, <code>http://user:pass@ip:port</code>, <code>socks5://ip:port</code>{" "}
                (ឬដាក់ Rotate Link នៅខាងក្រោយ <code>|https://...</code>)។ ពេលបង្កើតឆានែលថ្មី App នឹងចាប់ Proxy ទំនេរ ១ ដាក់ឱ្យស្វ័យប្រវត្តិ និងតេស្ត IP មុនផុស!
              </div>
              <textarea
                className="input-field"
                rows={3}
                style={{ fontSize: "0.76rem", fontFamily: "ui-monospace, Consolas, monospace" }}
                placeholder={"103.10.20.30:8080:myuser:mypass\n103.10.20.31:8080:myuser:mypass|https://rotate.example.com/key1\nsocks5://103.10.20.32:1080"}
                value={proxyPoolBulkText}
                onChange={(e) => setProxyPoolBulkText(e.target.value)}
              />
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.75rem", color: "#a7f3d0", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={autoAssignProxyOnCreate}
                    onChange={(e) => setAutoAssignProxyOnCreate(e.target.checked)}
                  />
                  <span>Auto-Assign Proxy ១ ស្វ័យប្រវត្តិរាល់ពេលបង្កើតឆានែលថ្មី</span>
                </label>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={importingProxyPool}
                  onClick={handleImportProxyPool}
                >
                  {importingProxyPool ? "⏳ កំពុងបញ្ចូល..." : "📥 បញ្ចូល Proxy Pool"}
                </button>
              </div>

              {(studioBrowser.proxyPool || []).length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: "5px", maxHeight: "170px", overflowY: "auto" }}>
                  {(studioBrowser.proxyPool || []).map((px) => (
                    <div
                      key={px.id}
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "6px",
                        padding: "6px 8px",
                        borderRadius: "8px",
                        background: "rgba(2, 6, 23, 0.55)",
                        border: "1px solid rgba(148, 163, 184, 0.16)",
                        fontSize: "0.74rem",
                      }}
                    >
                      <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: "180px", flex: 1 }}>
                        <span style={{ fontFamily: "ui-monospace, Consolas, monospace", color: "#e2e8f0" }}>
                          {px.healthy === true ? "✅" : px.healthy === false ? "❌" : "⚪"}{" "}
                          {px.displayUrl}
                          {px.rotateUrl ? " · 🔄 Rotate" : ""}
                        </span>
                        <span style={{ fontSize: "0.7rem", color: px.assignedProfileId ? "#6ee7b7" : "#94a3b8" }}>
                          {px.assignedProfileId
                            ? `🔒 កំពុងភ្ជាប់៖ ${px.assignedProfileLabel}`
                            : "🟢 ទំនេរ (ត្រៀម Auto-Assign)"}
                          {px.lastTestedIp ? ` · IP ចេញ: ${px.lastTestedIp} (${px.lastLatencyMs}ms)` : ""}
                          {px.healthy === false && px.lastError ? ` · ⚠️ ${px.lastError}` : ""}
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: "4px" }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          disabled={testingProxyKey === px.id}
                          onClick={() => handleTestProxy({ proxyId: px.id, key: px.id })}
                        >
                          {testingProxyKey === px.id ? "⏳" : "🧪 តេស្ត"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          title="លុប Proxy នេះចេញពី Pool"
                          onClick={() => handleRemoveProxyFromPool(px.id)}
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div
          style={{
            paddingTop: "12px",
            borderTop: "1px solid rgba(148, 163, 184, 0.2)",
            display: "flex",
            flexDirection: "column",
            gap: "8px",
          }}
        >
          <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "#cbd5e1" }}>
            ➕ បន្ថែម Gmail ថ្មី (1 Browser = 1 Channel ដាច់ដោយឡែក)
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <input
              type="text"
              className="input-field"
              style={{ flex: 1, minWidth: "200px" }}
              placeholder="ឈ្មោះឆានែល ឧ. ឆានែលធម៌ ២ ឬ រឿងព្រេងខ្មែរ..."
              value={newChromeProfileLabel}
              onChange={(e) => setNewChromeProfileLabel(e.target.value)}
            />
            <input
              type="text"
              className="input-field"
              style={{ flex: 1, minWidth: "200px" }}
              placeholder={
                (studioBrowser.proxyPool || []).some((p) => !p.assignedProfileId) && autoAssignProxyOnCreate
                  ? "ទុកទទេ = Auto-Assign Proxy ១ ពី Pool ស្វ័យប្រវត្តិ!"
                  : "Proxy (ជម្រើស) ឧ. ip:port:user:pass"
              }
              value={newChromeProfileProxy}
              onChange={(e) => setNewChromeProfileProxy(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              disabled={creatingChromeProfile}
              onClick={() => handleCreateChromeProfile(false)}
            >
              ➕ បង្កើតទុកសិន
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={creatingChromeProfile}
              onClick={() => handleCreateChromeProfile(true)}
            >
              {creatingChromeProfile ? "⏳ កំពុងបង្កើត..." : "🔑 បង្កើត & Login លើកដំបូង"}
            </button>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  // Landing Screen (if not signed in, not in Demo Mode, and not in Chrome Studio Mode)
  if ((status === "unauthenticated" || !session) && !isDemoMode && !studioBrowserMode) {
    return (
      <>
        <div
          id="pipelineStudioRoot"
          className="container"
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            minHeight: "100vh",
            gap: "1.5rem",
          }}
        >
          <div
            className="glass-panel animate-fade-in"
            style={{
              maxWidth: "600px",
              width: "100%",
              padding: "2.5rem",
              textAlign: "center",
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "6px 14px",
                borderRadius: "999px",
                background: "rgba(99, 102, 241, 0.16)",
                color: "#a5b4fc",
                fontSize: "0.82rem",
                fontWeight: 700,
                marginBottom: "1rem",
              }}
            >
              4-STAGE YOUTUBE PRODUCTION & BULK SCHEDULER (PORT 3005)
            </div>

            <h1
              style={{
                marginBottom: "0.8rem",
                fontSize: "2rem",
                fontWeight: 800,
                lineHeight: 1.3,
              }}
            >
              កម្មវិធីផលិត និងកំណត់ម៉ោងបង្ហោះវីដេអូ YouTube ៤ ដំណាក់កាល
            </h1>

            <p
              style={{
                marginBottom: "1.5rem",
                color: "var(--muted)",
                fontSize: "0.95rem",
              }}
            >
              ១. Download វីដេអូ ➔ ២. កាត់តក្នុង Khmer Video Clipper Pro ➔ ៣. ដាក់អក្សរ &
              Thumbnail ➔ ៤. បង្ហោះចូល YouTube Studio ពិតតាម Chrome (គ្មាន Private Lock)
            </p>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "10px",
                textAlign: "left",
                marginBottom: "1.8rem",
                padding: "14px",
                borderRadius: "12px",
                background: "rgba(0,0,0,0.28)",
                border: "1px solid var(--border)",
                fontSize: "0.84rem",
              }}
            >
              <div>➊ 📥 Download ពី Link ឬម៉ាស៊ីន</div>
              <div>➋ 🎬 Sync ជាមួយ Clipper Pro (5000)</div>
              <div>➌ 🎨 100% WYSIWYG Text & Thumbnail</div>
              <div>➍ 🌐 Chrome YouTube Studio Auto-Post</div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <button
                className="btn btn-success"
                onClick={() => handleOpenStudioChrome()}
                disabled={studioBrowserLoading}
                style={{ width: "100%", padding: "13px", fontSize: "1rem" }}
              >
                {studioBrowserLoading
                  ? "⏳ កំពុងបើក Chrome YouTube Studio..."
                  : "🌐 បើក Chrome ភ្ជាប់ YouTube Studio ពិត (ណែនាំ — មិនបាច់ធ្វើ API Keys!)"}
              </button>

              <button
                className="btn btn-secondary"
                onClick={startDemoMode}
                style={{ width: "100%", padding: "11px", fontSize: "0.92rem" }}
              >
                ⚡ សាកល្បងប្រព័ន្ធទាំង ៤ ដំណាក់កាល (Demo Mode)
              </button>

              <button
                className="btn btn-sm btn-secondary"
                onClick={handleConnectRealYouTubeChannel}
                style={{ width: "100%", opacity: 0.85 }}
              >
                ⚙️ ភ្ជាប់តាម Google Cloud OAuth API (ជម្រើសបន្ថែម)
              </button>
            </div>
          </div>
        </div>
        {oauthSetupModal}
      {chromeProfilesModal}
      </>
    );
  }

  return (
    <>
      <div
        id="pipelineStudioRoot"
        className="container animate-fade-in"
        style={{ paddingBottom: "130px" }}
      >
      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div
          style={{
            position: "fixed",
            top: "20px",
            right: "20px",
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            zIndex: 300,
            maxWidth: "420px",
          }}
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="glass-panel animate-fade-in"
              style={{
                padding: "12px 16px",
                borderLeft: `4px solid ${toast.type === "success"
                  ? "var(--success)"
                  : toast.type === "error"
                    ? "var(--danger)"
                    : "var(--info)"
                  }`,
                background: "rgba(18, 22, 31, 0.96)",
                fontSize: "0.88rem",
                fontWeight: 500,
              }}
            >
              {toast.text}
            </div>
          ))}
        </div>
      )}

      {/* Demo Banner */}
      {isDemoMode && (
        <div className="studio-demo-strip">
          <span style={{ fontWeight: 600 }}>
            ⚡ ទម្រង់សាកល្បង (Demo Mode) — មុខងារ Download, Clipper Pro និង Thumbnail ដំណើរការពិតប្រាកដ
          </span>
          <div style={{ display: "flex", gap: "8px" }}>
            <button className="btn btn-sm btn-secondary" onClick={resetDemoData}>
              កំណត់ឡើងវិញ
            </button>
            <button
              className="btn btn-sm btn-danger"
              onClick={() => {
                setIsDemoMode(false);
                setChanges({});
              }}
            >
              ចាកចេញ Demo
            </button>
          </div>
        </div>
      )}

      {/* Top Studio Header Bar */}
      <div className="studio-topbar">
        {(() => {
          const isChromeReady = Boolean(
            studioBrowser.loggedIn || studioBrowser.readyForSilentPost || studioBrowser.channelId
          );
          const showChromeChannelBar =
            studioBrowser.profiles.length > 0 &&
            (studioBrowserMode || isChromeReady || studioBrowser.profiles.length > 1);
          const totalChannelCount = studioBrowser.profiles.reduce(
            (sum, p) => sum + Math.max(1, p.brandChannels?.length || 0),
            0
          );
          const activeSelectValue = `${activeChromeProfileId}::${studioBrowser.channelId || ""}`;

          return (
            <div style={{ display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap" }}>
              {(isChromeReady && studioBrowser.channelAvatarUrl) ||
              activeChannel?.thumbnailUrl ? (
                <Image
                  src={
                    (isChromeReady && studioBrowser.channelAvatarUrl) ||
                    activeChannel?.thumbnailUrl ||
                    ""
                  }
                  alt={
                    (isChromeReady && studioBrowser.channelName) ||
                    activeChannel?.title ||
                    "YouTube Channel"
                  }
                  width={42}
                  height={42}
                  unoptimized
                  style={{
                    borderRadius: "12px",
                    objectFit: "cover",
                    border: isChromeReady
                      ? "1px solid rgba(16, 185, 129, 0.75)"
                      : "1px solid rgba(245, 158, 11, 0.55)",
                  }}
                />
              ) : (
                <div
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: "12px",
                    background: isChromeReady
                      ? "linear-gradient(135deg, #059669, #10b981)"
                      : "linear-gradient(135deg, #f59e0b, #e11d48)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontWeight: 800,
                    color: "#fff",
                    fontSize: "0.95rem",
                  }}
                >
                  YT
                </div>
              )}

              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.78rem", color: "var(--muted)", fontWeight: 600 }}>
                    ឆានែលគោលដៅ
                  </span>

                  {showChromeChannelBar ? (
                    <>
                      <div
                        className="channel-selector-box"
                        style={{
                          borderColor: isChromeReady
                            ? "rgba(16, 185, 129, 0.65)"
                            : "rgba(245, 158, 11, 0.5)",
                          background: isChromeReady
                            ? "rgba(16, 185, 129, 0.13)"
                            : "rgba(245, 158, 11, 0.1)",
                        }}
                      >
                        <select
                          className="select-field"
                          style={{
                            border: "none",
                            background: "transparent",
                            padding: "2px 6px",
                            fontWeight: 700,
                            fontSize: "0.88rem",
                            width: "auto",
                            color: isChromeReady ? "#6ee7b7" : "#fde68a",
                          }}
                          value={activeSelectValue}
                          onChange={(e) => {
                            const [profId, brandId] = e.target.value.split("::");
                            handleSelectChromeProfile(profId, brandId || undefined);
                          }}
                        >
                          {studioBrowser.profiles.map((prof) => {
                            const brands = prof.brandChannels || [];
                            const icon = prof.browserRunning
                              ? "🟢"
                              : prof.channelId
                              ? "🤫"
                              : "🔑";
                            if (brands.length > 1) {
                              return (
                                <optgroup
                                  key={prof.id}
                                  label={`${prof.label} (Port ${prof.port})`}
                                >
                                  {brands.map((bc) => (
                                    <option
                                      key={`${prof.id}::${bc.channelId}`}
                                      value={`${prof.id}::${bc.channelId}`}
                                    >
                                      {icon} {bc.channelName}
                                    </option>
                                  ))}
                                </optgroup>
                              );
                            }
                            return (
                              <option
                                key={`${prof.id}::${prof.channelId || ""}`}
                                value={`${prof.id}::${prof.channelId || ""}`}
                              >
                                {icon} {prof.channelName || prof.label}
                                {prof.channelId ? " (Post BG)" : " (ត្រូវ Login ម្ដង)"}
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      {studioBrowser.browserRunning ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={handleCloseStudioChrome}
                            disabled={studioBrowserLoading}
                            title="បិទ Chrome សន្សំ RAM (នៅតែ Post BG បានដដែល!)"
                          >
                            💤 បិទ Chrome
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => handleOpenStudioChrome()}
                            disabled={studioBrowserLoading}
                          >
                            🌐 មើល Chrome
                          </button>
                        </>
                      ) : isChromeReady ? (
                        <>
                          <span
                            style={{
                              fontSize: "0.74rem",
                              fontWeight: 700,
                              padding: "4px 9px",
                              borderRadius: "999px",
                              background: "rgba(16, 185, 129, 0.16)",
                              border: "1px solid rgba(52, 211, 153, 0.45)",
                              color: "#6ee7b7",
                            }}
                          >
                            🤫 Post BG · 0 MB RAM
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            title="បើក Chrome សម្រាប់ Login ឡើងវិញ ឬប្ដូរគណនី"
                            onClick={() => handleOpenStudioChrome()}
                            disabled={studioBrowserLoading}
                          >
                            🔑
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm btn-success"
                          onClick={() =>
                            handleOpenStudioChrome(activeChromeProfileId, {
                              trackAutoClose: true,
                            })
                          }
                          disabled={studioBrowserLoading}
                        >
                          {studioBrowserLoading
                            ? "⏳ កំពុងបើក..."
                            : "🔑 Login លើកដំបូង"}
                        </button>
                      )}

                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setShowChromeProfilesModal(true)}
                      >
                        + ឆានែល ({totalChannelCount})
                      </button>

                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        title="ពិនិត្យស្ថានភាពឆានែល Chrome បច្ចុប្បន្ន"
                        onClick={() => refreshStudioBrowserStatus(true, true)}
                      >
                        ↻
                      </button>
                    </>
                  ) : (
                    <>
                      {channelsList.length > 0 && (
                        <div className="channel-selector-box">
                          <select
                            className="select-field"
                            style={{
                              border: "none",
                              background: "transparent",
                              padding: "2px 6px",
                              fontWeight: 700,
                              fontSize: "0.9rem",
                              width: "auto",
                            }}
                            value={selectedChannelId}
                            onChange={(e) => handleSelectChannel(e.target.value)}
                          >
                            {channelsList.map((ch) => (
                              <option key={ch.id} value={ch.id}>
                                {ch.title} ({ch.subscriberCount?.toLocaleString() || 0} subs)
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <button
                        type="button"
                        className="btn btn-sm btn-success"
                        onClick={() =>
                          handleOpenStudioChrome(activeChromeProfileId, {
                            trackAutoClose: true,
                          })
                        }
                        disabled={studioBrowserLoading}
                      >
                        {studioBrowserLoading
                          ? "⏳ កំពុងបើក Chrome..."
                          : "🔑 Login ឆានែល YouTube លើកដំបូង"}
                      </button>

                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setShowChromeProfilesModal(true)}
                      >
                        🧩 ឆានែល
                      </button>

                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        title="កំណត់ Google OAuth API Keys (ជម្រើសបន្ថែម)"
                        onClick={() => setShowOAuthSetupModal(true)}
                      >
                        ⚙️ API
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <span className="studio-stat-chip">
            ឃ្លីបផលិត <strong style={{ color: "#34d399" }}>{productionClips.length}</strong>
          </span>
          <span className="studio-stat-chip">
            លើឆានែល <strong style={{ color: "#fbbf24" }}>{videos.length}</strong>
          </span>
          <button
            className={`pill-btn ${lang === "km" ? "active" : ""}`}
            onClick={() => setLang("km")}
          >
            ខ្មែរ
          </button>
          <button
            className={`pill-btn ${lang === "en" ? "active" : ""}`}
            onClick={() => setLang("en")}
          >
            EN
          </button>
          <button
            className="btn btn-sm btn-secondary"
            onClick={() => {
              fetchLocalPipelineAssets();
              if (!isDemoMode) fetchVaultAndChannelVideos(selectedChannelId);
            }}
          >
            ↻ ផ្ទុកឡើងវិញ
          </button>
          {!isDemoMode && session && (
            <button className="btn btn-sm btn-danger" onClick={() => signOut()}>
              ចាកចេញ
            </button>
          )}
        </div>
      </div>

      {/* 4-STAGE PIPELINE STEPPER NAVIGATION */}
      <div className="pipeline-stepper">
        <button
          type="button"
          className={`stage-step-btn ${activeStage === 1 ? "active-stage" : ""}`}
          onClick={() => setActiveStage(1)}
        >
          <div className="stage-num-circle">១</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>
              ទាញយកវីដេអូ
            </div>
            <div style={{ fontSize: "0.75rem", opacity: 0.78 }}>
              {downloadedFiles.length} ឯកសារក្នុងម៉ាស៊ីន
            </div>
          </div>
        </button>

        <button
          type="button"
          className={`stage-step-btn ${activeStage === 2 ? "active-stage" : ""}`}
          onClick={() => {
            fetchLocalPipelineAssets();
            if (!clipperIframeUrl.includes("autoload_video=") && stage2AllClips.length > 0) {
              handleSendToClipperPro(stage2AllClips[0], true);
            } else {
              setActiveStage(2);
            }
          }}
        >
          <div className="stage-num-circle">២</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>
              កាត់តឃ្លីប (Clipper Pro)
            </div>
            <div style={{ fontSize: "0.75rem", opacity: 0.78 }}>
              {stage2AllClips.length} វីដេអូ • Switch កែម្ដងមួយ
            </div>
          </div>
        </button>

        <button
          type="button"
          className={`stage-step-btn ${activeStage === 3 ? "active-stage" : ""}`}
          onClick={() => enterStage3Synced()}
        >
          <div className="stage-num-circle">៣</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>
              Thumbnail & ចំណងជើង
            </div>
            <div style={{ fontSize: "0.75rem", opacity: 0.78 }}>
              {productionClips.length} ឃ្លីបផលិត • Sync ពីផ្ទាំង ២
            </div>
          </div>
        </button>

        <button
          type="button"
          className={`stage-step-btn ${activeStage === 4 ? "active-stage" : ""}`}
          onClick={() => setActiveStage(4)}
        >
          <div className="stage-num-circle">៤</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>
              បង្ហោះ & កំណត់ម៉ោង
            </div>
            <div style={{ fontSize: "0.75rem", opacity: 0.78 }}>
              Draft / Public / កាលវិភាគ
            </div>
          </div>
        </button>

        <button
          type="button"
          className={`stage-step-btn ${activeStage === 5 ? "active-stage" : ""}`}
          onClick={() => setActiveStage(5)}
        >
          <div className="stage-num-circle">៥</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: "0.94rem" }}>
              វិភាគ & យុទ្ធសាស្ត្រ
            </div>
            <div style={{ fontSize: "0.75rem", opacity: 0.78 }}>
              Audit • គូប្រជែង • CTR
            </div>
          </div>
        </button>
      </div>

      {error && (
        <div
          className="glass-card"
          style={{
            backgroundColor: "rgba(239, 68, 68, 0.12)",
            border: "1px solid var(--danger)",
            marginBottom: "1.2rem",
          }}
        >
          ⚠️ {error}
        </div>
      )}

      {/* ===================================================================== */}
      {/* STAGE 1: DOWNLOAD & IMPORT VIDEOS                                     */}
      {/* ===================================================================== */}
      {activeStage === 1 && (
        <div className="studio-surface animate-fade-in" style={{ padding: "22px" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "12px",
              marginBottom: "18px",
              paddingBottom: "14px",
              borderBottom: "1px solid var(--studio-border)",
            }}
          >
            <div>
              <h2 className="studio-section-title">
                ដំណាក់កាលទី ១៖ ទាញយកវីដេអូ (Download & Import)
              </h2>
              <p className="studio-section-sub">
                បិទភ្ជាប់ Link ពី YouTube / TikTok / Facebook ឬជ្រើសឯកសារវីដេអូពីក្នុងកុំព្យូទ័រ
              </p>
            </div>

            <button
              type="button"
              className="btn studio-btn-amber"
              onClick={() => {
                if (downloadedFiles.length > 0) {
                  handleSendToClipperPro(downloadedFiles[0]);
                } else {
                  setActiveStage(2);
                }
              }}
            >
              ទៅដំណាក់កាលទី ២ (Clipper Pro) ➔
            </button>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
              gap: "18px",
              marginBottom: "22px",
            }}
          >
            {/* URL Downloader Box */}
            <div className="glass-card">
              <label
                style={{
                  display: "block",
                  fontWeight: 700,
                  fontSize: "0.9rem",
                  marginBottom: "8px",
                }}
              >
                🔗 ទាញយកតាមរយៈ Link (១ បន្ទាត់ ១ Link):
              </label>
              <textarea
                rows={4}
                className="textarea-field"
                placeholder={
                  "https://www.youtube.com/watch?v=...\nhttps://www.tiktok.com/@.../video/..."
                }
                value={downloadUrlsText}
                onChange={(e) => setDownloadUrlsText(e.target.value)}
              />
              <div
                style={{
                  marginTop: "10px",
                  display: "flex",
                  justifyContent: "flex-end",
                }}
              >
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleDownloadUrls}
                  disabled={isDownloading}
                >
                  {isDownloading
                    ? "កំពុងទាញយកវីដេអូ..."
                    : "⬇️ ទាញយកវីដេអូឥឡូវនេះ (Download)"}
                </button>
              </div>
            </div>

            {/* Local File Import Box */}
            <div
              className="glass-card"
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                alignItems: "center",
                textAlign: "center",
                border: "2px dashed rgba(99, 102, 241, 0.45)",
              }}
            >
              <div style={{ fontSize: "2rem", marginBottom: "8px" }}>📂</div>
              <h3 style={{ fontSize: "1rem", fontWeight: 700, marginBottom: "6px" }}>
                ឬ នាំចូលវីដេអូពីក្នុងកុំព្យូទ័ររបស់បងផ្ទាល់
              </h3>
              <p
                style={{
                  fontSize: "0.82rem",
                  color: "var(--muted)",
                  marginBottom: "14px",
                }}
              >
                គាំទ្រឯកសារ .MP4, .WEBM, .MOV (អាចជ្រើសរើសម្ដងច្រើនវីដេអូ)
              </p>
              <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
                📁 ជ្រើសរើសឯកសារវីដេអូពីម៉ាស៊ីន
                <input
                  type="file"
                  accept="video/*"
                  multiple
                  style={{ display: "none" }}
                  onChange={handleLocalFileUpload}
                />
              </label>
            </div>
          </div>

          {/* Downloaded Videos List + Dharma 16:9 Crop & Trim Settings */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "12px",
              marginBottom: "12px",
            }}
          >
            <h3 style={{ fontSize: "1.05rem", fontWeight: 700 }}>
              📋 វីដេអូដែលទាញយករួចក្នុងម៉ាស៊ីន ({downloadedFiles.length})
            </h3>
            <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", fontSize: "0.82rem" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span>កាត់អក្សរខាងលើ (%):</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  className="input-field"
                  style={{ width: "70px", padding: "4px 8px" }}
                  value={cropTopPercent}
                  onChange={(e) => setCropTopPercent(Number(e.target.value) || 0)}
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span>កាត់ចុងវីដេអូ Outro (វិនាទី):</span>
                <input
                  type="number"
                  min={0}
                  max={60}
                  className="input-field"
                  style={{ width: "70px", padding: "4px 8px" }}
                  value={trimOutroSeconds}
                  onChange={(e) => setTrimOutroSeconds(Number(e.target.value) || 0)}
                />
              </label>
            </div>
          </div>

          {downloadedFiles.length === 0 ? (
            <div
              className="glass-card"
              style={{ textAlign: "center", padding: "2rem", color: "var(--muted)" }}
            >
              មិនទាន់មានវីដេអូក្នុងថត <code>downloads/</code> នៅឡើយទេ។ សូមទាញយកតាម Link
              ឬនាំចូលវីដេអូពីខាងលើ ឬចូលទៅដំណាក់កាលទី ២ ដើម្បីយកឃ្លីបពី Khmer Video
              Clipper Pro។
            </div>
          ) : (
            <div className="grid-layout">
              {downloadedFiles.map((item) => (
                <div
                  key={item.id}
                  className="glass-card"
                  style={{ display: "flex", flexDirection: "column", gap: "10px" }}
                >
                  <video
                    src={item.streamUrl}
                    controls
                    preload="metadata"
                    style={{
                      width: "100%",
                      borderRadius: "8px",
                      aspectRatio: "16/9",
                      background: "#000",
                    }}
                  />
                  <div style={{ fontWeight: 700, fontSize: "0.95rem" }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                    ទំហំ៖ {item.sizeFormatted} • ឯកសារ៖ {item.filename}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "8px",
                      marginTop: "auto",
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-sm btn-success"
                      style={{ whiteSpace: "normal", textAlign: "center", lineHeight: 1.35 }}
                      onClick={() => handleConvertTikTokToDharma16x9(item)}
                      disabled={isConverting16x9}
                    >
                      {isConverting16x9
                        ? "⏳ កំពុងបម្លែងទៅជា 16:9 ស្ទីលព្រះភិក្ខុពិសី..."
                        : "🙏 បម្លែងទៅជា YouTube 16:9 (ស្ទីលព្រះភិក្ខុពិសី)"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => handleSendToClipperPro(item)}
                    >
                      🎬 បញ្ជូនទៅកាត់ក្នុង Clipper Pro (ជំហាន ២) ➔
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => addClipsToPipelineStage3([item])}
                    >
                      🎨 រំលងការកាត់ ➔ ទៅដាក់ Thumbnail & Title (ជំហាន ៣) ➔
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* STAGE 2: EDIT WITH KHMER VIDEO CLIPPER PRO + MULTI-CLIP SWITCHER      */}
      {/* Kept mounted once opened so switching Stage 2 <-> 3 NEVER resets edits */}
      {/* ===================================================================== */}
      {(hasMountedStage2 || activeStage === 2) && (
        <div
          className="animate-fade-in"
          style={{
            display: activeStage === 2 ? "flex" : "none",
            flexDirection: "column",
            gap: "18px",
          }}
        >
          <div className="studio-surface" style={{ overflow: "hidden" }}>
            {/* Top Bar of Stage 2 */}
            <div className="studio-section-header">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <h2 className="studio-section-title">
                    ដំណាក់កាលទី ២៖ កាត់តឃ្លីបម្ដងមួយ (Clipper Pro Studio)
                  </h2>
                  <span
                    className={`badge ${clipperOnline ? "badge-public" : "badge-unlisted"}`}
                  >
                    {clipperOnline
                      ? clipperRemoteHost
                        ? `● Online (PC Server ${clipperRemoteHost}:5000)`
                        : "● Online (Port 5000)"
                      : "○ Offline"}
                  </span>
                </div>
                <p className="studio-section-sub">
                  ដាក់រូប+Mask នៅទីនេះ រួចចុច <strong>បន្តទៅផ្ទាំងទី ៣ ➔</strong> ភ្លាមៗ (មិនបាច់ចុច Export នៅទីនេះទេ — ផ្ទាំងទី ៣ នឹងបង្ហាញ Mask ភ្លាម និង Export រួមគ្នា Mask + អក្សរ តែ ១ ដងគត់!)
                </p>
              </div>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                {!clipperOnline && (
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    onClick={handleStartClipperServer}
                    disabled={loadingClipper}
                  >
                    បើក Clipper Pro
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={fetchLocalPipelineAssets}
                >
                  ↻ ស្កេនឃ្លីបថ្មី
                </button>
                {(clipperClips.length > 0 || staleClipperCount > 0) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => handleClearClipperClips()}
                    disabled={loadingClipper}
                    title="សម្អាតឃ្លីបចាស់ៗចេញពីបញ្ជី និង PC Server"
                  >
                    🧹 សម្អាតឃ្លីប ({clipperClips.length || staleClipperCount})
                  </button>
                )}
                <a
                  href={clipperIframeUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm btn-secondary"
                >
                  ↗ បើកពេញអេក្រង់
                </a>
                <button
                  type="button"
                  className="btn btn-sm studio-btn-amber"
                  onClick={() => {
                    if (stage2SelectedOutputIds.length > 0) {
                      setSelectedLocalIds(stage2SelectedOutputIds);
                      enterStage3Synced(stage2SelectedOutputIds[0]);
                    } else {
                      enterStage3Synced(activeClipperItem?.id);
                    }
                  }}
                >
                  បន្តទៅផ្ទាំងទី ៣ ({stage2SelectedOutputIds.length || productionClips.length}) ➔
                </button>
              </div>
            </div>

            {/* 2-COLUMN WORKSPACE: LEFT = MULTI-CLIP SWITCHER, RIGHT = CLIPPER PRO EDITOR */}
            <div className="stage2-workspace">
              {/* Left Sidebar: Clip Switcher Queue */}
              <aside className="stage2-sidebar">
                <div className="stage2-sidebar-head">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: 700, fontSize: "0.88rem" }}>
                      បញ្ជីឃ្លីបសម្រាប់ Switch ({stage2AllClips.length})
                    </span>
                    {stage2AllClips.length > 0 && (
                      <span style={{ fontSize: "0.75rem", color: "#fbbf24", fontWeight: 700 }}>
                        {activeClipperIndex + 1} / {stage2AllClips.length}
                      </span>
                    )}
                  </div>

                  {/* Quick Prev / Next Switch Controls */}
                  <div className="stage2-nav-controls">
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      style={{ flex: 1 }}
                      disabled={stage2AllClips.length <= 1}
                      onClick={() => handleStepClipperClip(-1)}
                    >
                      ◀ វីដេអូមុន
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      style={{ flex: 1 }}
                      disabled={stage2AllClips.length <= 1}
                      onClick={() => handleStepClipperClip(1)}
                    >
                      វីដេអូបន្ទាប់ ▶
                    </button>
                  </div>

                  {hiddenSampleClipsCount > 0 && (
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                        fontSize: "0.74rem",
                        color: "var(--muted)",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={showClipperProjectSamples}
                        onChange={(e) => setShowClipperProjectSamples(e.target.checked)}
                      />
                      បង្ហាញឯកសារសាកល្បង Clipper ({hiddenSampleClipsCount})
                    </label>
                  )}
                </div>

                <div className="stage2-clip-list">
                  {stage2AllClips.length === 0 ? (
                    <div
                      style={{
                        padding: "24px 12px",
                        textAlign: "center",
                        color: "var(--muted)",
                        fontSize: "0.82rem",
                      }}
                    >
                      មិនទាន់មានវីដេអូទេ។ សូមទាញយកវីដេអូនៅដំណាក់កាលទី ១ ជាមុនសិន។
                    </div>
                  ) : (
                    stage2AllClips.map((clip, idx) => {
                      const isActive = activeClipperItem?.id === clip.id;
                      const isDone = editedClipIds.includes(clip.id);
                      return (
                        <div
                          key={clip.id}
                          className={`stage2-clip-item ${isActive ? "is-active" : ""}`}
                          onClick={() => handleSendToClipperPro(clip, false)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSendToClipperPro(clip, false);
                            }
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
                            <span style={{ fontSize: "0.72rem", color: "var(--muted)", fontWeight: 700 }}>
                              #{idx + 1} • {clip.source === "downloads" ? "វីដេអូដើម" : "ឃ្លីប Clipper"}
                            </span>
                            <span
                              className={`stage2-status-pill ${
                                isActive ? "editing" : isDone ? "done" : "queued"
                              }`}
                            >
                              {isActive ? "កំពុងកែ" : isDone ? "✓ កាត់រួច" : "រង់ចាំ"}
                            </span>
                          </div>

                          <div className="stage2-clip-title">{clip.title}</div>

                          <div className="stage2-clip-meta">
                            <span>{clip.sizeFormatted}</span>
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              style={{ padding: "2px 8px", fontSize: "0.7rem" }}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleMarkClipDone(clip.id);
                              }}
                            >
                              {isDone ? "ដកសញ្ញារួច" : "✓ សម្គាល់ថារួច"}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </aside>

              {/* Right Main Area: Active Clip Header + Embedded Clipper Pro */}
              <div className="stage2-editor-pane">
                <div className="stage2-active-bar">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
                    <span className="badge badge-scheduled">កំពុងកែ</span>
                    <span
                      style={{
                        fontWeight: 700,
                        fontSize: "0.9rem",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        maxWidth: "460px",
                      }}
                    >
                      {activeClipperItem?.title || "ជ្រើសរើសវីដេអូពីបញ្ជីខាងឆ្វេង"}
                    </span>
                  </div>

                  <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                    {activeClipperItem && (
                      <button
                        type="button"
                        className="btn btn-sm btn-success"
                        onClick={() => {
                          if (!editedClipIds.includes(activeClipperItem.id)) {
                            toggleMarkClipDone(activeClipperItem.id);
                          }
                          if (stage2AllClips.length > 1) {
                            handleStepClipperClip(1);
                          } else {
                            addToast("success", "បានសម្គាល់វីដេអូនេះថាកាត់រួចរាល់!");
                          }
                        }}
                      >
                        ✓ រួចឃ្លីបនេះ {stage2AllClips.length > 1 ? "➔ ទៅឃ្លីបបន្ទាប់" : ""}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => setShowEmbeddedClipper((p) => !p)}
                    >
                      {showEmbeddedClipper ? "លាក់ផ្ទាំងកាត់ត" : "បង្ហាញផ្ទាំងកាត់ត"}
                    </button>
                  </div>
                </div>

                {clipperStretchBugDetected && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "10px",
                      padding: "10px 14px",
                      marginBottom: "8px",
                      borderRadius: "10px",
                      background: "rgba(245, 158, 11, 0.14)",
                      border: "1px solid rgba(245, 158, 11, 0.45)",
                      color: "#fde68a",
                      fontSize: "0.8rem",
                    }}
                  >
                    <span>
                      ⚠️ <strong>រកឃើញកំហុសវីដេអូឈរ (9:16) ទ្រាយផ្ដេកលើ PC Server ({clipperRemoteHost || "localhost"}:5000)៖</strong>{" "}
                      សូមចុច <code>Fix-Clipper-Stretch.bat</code> លើ PC Server តែ ១ ដង រួចចុច «ពិនិត្យម្ដងទៀត» មុន Export!
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      disabled={checkingClipperStretch}
                      onClick={handleRecheckClipperStretchStatus}
                    >
                      {checkingClipperStretch ? "⏳ កំពុងពិនិត្យ..." : "↻ ពិនិត្យម្ដងទៀត"}
                    </button>
                  </div>
                )}

                {showEmbeddedClipper ? (
                  clipperOnline ? (
                    <iframe
                      ref={clipperIframeRef}
                      key={clipperIframeUrl}
                      src={clipperIframeUrl}
                      title="Khmer Video Clipper Pro Studio"
                      allow="clipboard-read; clipboard-write"
                      style={{ width: "100%", height: "720px", border: "none", background: "#000" }}
                    />
                  ) : (
                    <div
                      style={{
                        height: "420px",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "14px",
                        padding: "24px",
                        textAlign: "center",
                        color: "var(--muted)",
                        background: "rgba(0, 0, 0, 0.35)",
                      }}
                    >
                      <div style={{ fontSize: "1.05rem", fontWeight: 700, color: "var(--foreground)" }}>
                        {loadingClipper
                          ? "កំពុងដាស់ Khmer Video Clipper Pro (Port 5000) ដោយស្វ័យប្រវត្តិ..."
                          : "Khmer Video Clipper Pro (Port 5000) កំពុងបិទ (Offline)"}
                      </div>
                      <div style={{ fontSize: "0.86rem", maxWidth: "520px", lineHeight: 1.6 }}>
                        {clipperFolderExists === false
                          ? "ម៉ាស៊ីននេះមិនមែនជា PC Server ដែលផ្ទុកកូដ Clipper Pro ទេ។ សូមបើក Browser ចូលទៅកាន់ IP របស់ម៉ាស៊ីន PC Server ផ្ទាល់ (ឧ. http://<IP-PC-Server>:3005) នោះផ្ទាំងទាំង ៤ នឹងបើក Auto ១០០% ដោយមិនស៊ី Storage លើម៉ាស៊ីននេះឡើយ!"
                          : "សូមចុចប៊ូតុងខាងក្រោមដើម្បីដាស់ Server Port 5000 ស្ងាត់ៗនៅលើ PC Server រួចផ្ទាំងកាត់តនឹងបង្ហាញឡើងដោយស្វ័យប្រវត្តិ។"}
                        {serverLanIps.length > 0 && clipperFolderExists !== false && (
                          <div style={{ marginTop: "6px", fontSize: "0.78rem", opacity: 0.85 }}>
                            🌐 Link សម្រាប់បើកពី PC ផ្សេង៖{" "}
                            <code>http://{serverLanIps[0]}:3005</code>
                          </div>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", justifyContent: "center" }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-success"
                          onClick={handleStartClipperServer}
                          disabled={loadingClipper}
                        >
                          {loadingClipper ? "កំពុងបើក Clipper Pro..." : "▶ បើក Clipper Pro (Port 5000)"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={fetchLocalPipelineAssets}
                          disabled={loadingClipper}
                        >
                          ↻ ពិនិត្យម្ដងទៀត
                        </button>
                      </div>
                    </div>
                  )
                ) : (
                  <div
                    style={{
                      height: "240px",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "12px",
                      color: "var(--muted)",
                    }}
                  >
                    <span>ផ្ទាំង Clipper Pro ត្រូវបានលាក់ជាបណ្ដោះអាសន្ន</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => setShowEmbeddedClipper(true)}
                    >
                      បង្ហាញផ្ទាំង Clipper Pro វិញ
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Exported Clips Ready to Move to Stage 3 */}
          <div className="studio-surface" style={{ padding: "18px 20px" }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
                marginBottom: "14px",
              }}
            >
              <div>
                <h3 style={{ fontSize: "1.02rem", fontWeight: 700 }}>
                  ឃ្លីបដែលកាត់រួចពី Clipper Pro ({visibleClipperOutputClips.length})
                </h3>
                <p style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                  ធីកជ្រើសឃ្លីបដែលចង់ដាក់ Thumbnail ឬចុច «កែម្ដងទៀត» ដើម្បីបើកក្នុង Clipper Pro
                </p>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                {visibleClipperOutputClips.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() =>
                      setStage2SelectedOutputIds((prev) =>
                        prev.length === visibleClipperOutputClips.length
                          ? []
                          : visibleClipperOutputClips.map((c) => c.id)
                      )
                    }
                  >
                    {stage2SelectedOutputIds.length === visibleClipperOutputClips.length
                      ? "ដកការជ្រើសទាំងអស់"
                      : "ធីកទាំងអស់"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm studio-btn-amber"
                  disabled={visibleClipperOutputClips.length === 0}
                  onClick={() => {
                    const list =
                      stage2SelectedOutputIds.length > 0
                        ? visibleClipperOutputClips.filter((c) =>
                            stage2SelectedOutputIds.includes(c.id)
                          )
                        : visibleClipperOutputClips;
                    addClipsToPipelineStage3(list);
                  }}
                >
                  បញ្ជូនទៅផ្ទាំងទី ៣ ({stage2SelectedOutputIds.length || visibleClipperOutputClips.length}) ➔
                </button>
              </div>
            </div>

            {visibleClipperOutputClips.length === 0 ? (
              <div
                style={{
                  textAlign: "center",
                  padding: "1.8rem",
                  color: "var(--muted)",
                  fontSize: "0.86rem",
                  borderRadius: "12px",
                  background: "rgba(255,255,255,0.02)",
                  border: "1px dashed var(--studio-border-strong)",
                }}
              >
                មិនទាន់មានឃ្លីប Export ថ្មីទេ។ បន្ទាប់ពី Export ក្នុង Clipper Pro ខាងលើ សូមចុច «↻ ស្កេនឃ្លីបថ្មី»។
              </div>
            ) : (
              <div className="grid-layout">
                {visibleClipperOutputClips.map((clip) => {
                  const isSelected = stage2SelectedOutputIds.includes(clip.id);
                  const inQueue = localQueue.some((i) => i.id === clip.id);
                  return (
                    <div
                      key={clip.id}
                      className={`glass-card ${isSelected || inQueue ? "selected" : ""}`}
                      style={{ display: "flex", flexDirection: "column", gap: "10px", padding: "14px" }}
                    >
                      <video
                        src={clip.streamUrl}
                        controls
                        preload="metadata"
                        style={{
                          width: "100%",
                          borderRadius: "8px",
                          aspectRatio: "16/9",
                          background: "#000",
                        }}
                      />
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "6px",
                            fontSize: "0.8rem",
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() =>
                              setStage2SelectedOutputIds((prev) =>
                                prev.includes(clip.id)
                                  ? prev.filter((id) => id !== clip.id)
                                  : [...prev, clip.id]
                              )
                            }
                          />
                          ជ្រើសរើស
                        </label>
                        <span style={{ fontSize: "0.76rem", color: "var(--muted)" }}>
                          {clip.sizeFormatted}
                        </span>
                      </div>
                      <h4 style={{ fontSize: "0.9rem", fontWeight: 700, lineHeight: 1.35 }}>
                        {clip.title}
                      </h4>
                      <div style={{ display: "flex", gap: "6px", marginTop: "auto" }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          style={{ flex: 1 }}
                          onClick={() => handleSendToClipperPro(clip, false)}
                        >
                          កែម្ដងទៀត
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${inQueue ? "btn-success" : "btn-primary"}`}
                          style={{ flex: 1 }}
                          onClick={() => addClipsToPipelineStage3([clip])}
                        >
                          {inQueue ? "✓ ក្នុងជំហាន ៣" : "ទៅផ្ទាំងទី ៣ ➔"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* STAGE 3: 3-COLUMN VISUAL THUMBNAIL & TITLE STUDIO                     */}
      {/* ===================================================================== */}
      {activeStage === 3 && (
        <div className="animate-fade-in">
          <div className="studio-surface" style={{ overflow: "hidden" }}>
            {/* Top Bar */}
            <div className="studio-section-header">
              <div>
                <h2 className="studio-section-title">
                  ដំណាក់កាលទី ៣៖ ដាក់អក្សរលើវីដេអូ & Thumbnail (មិនទាន់ Export ទេ)
                </h2>
                <p className="studio-section-sub">
                  កែអក្សរច្រើនជួរ/ពណ៌/ស្រមោល/ទីតាំង ➔ រក្សាទុកភ្លាមៗ (០ វិនាទី) ➔ ទៅ Export & Post ក្នុងផ្ទាំងទី ៤
                </p>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={fetchLocalPipelineAssets}
                  disabled={loadingClipper}
                >
                  ↻ ស្កេនវីដេអូថ្មីពីផ្ទាំង ២
                </button>
                {(clipperClips.length > 0 || staleClipperCount > 0) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => handleClearClipperClips()}
                    disabled={loadingClipper}
                  >
                    🧹 សម្អាតឃ្លីប ({clipperClips.length || staleClipperCount})
                  </button>
                )}
                {localQueue.length === 0 && (downloadedFiles.length > 0 || clipperClips.length > 0) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() =>
                      addClipsToPipelineStage3(
                        clipperClips.length > 0 ? clipperClips : downloadedFiles
                      )
                    }
                  >
                    + ទាញឃ្លីបពីជំហាន ១/២ ({clipperClips.length || downloadedFiles.length})
                  </button>
                )}
                <button
                  type="button"
                  className="btn studio-btn-amber"
                  onClick={handleRenderStage3AndProceedToStage4}
                >
                  💾 រក្សាទុក & ទៅផ្ទាំងទី ៤ (Export & Post) ➔
                </button>
              </div>
            </div>

            {/* 3-COLUMN STUDIO WORKSPACE */}
            <div className="stage3-workspace">
              {/* COLUMN 1 (LEFT): VIDEO FILMSTRIP SELECTOR (SYNCED WITH STAGE 2) */}
              <aside className="stage3-filmstrip">
                <div className="stage3-filmstrip-head">
                  {/* Source Switcher: Production Clips (Synced w/ Stage 2) vs Channel Videos */}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "5px" }}>
                    <button
                      type="button"
                      className={`stage3-tab-btn ${stage3SourceTab === "production" ? "active" : ""}`}
                      style={{ padding: "6px 6px", fontSize: "0.75rem" }}
                      onClick={() => {
                        setStage3SourceTab("production");
                        setStage3Tab("overlay");
                        if (stage3ProductionItems[0]) {
                          handleSelectStage3Item(
                            activeClipperItemId &&
                              stage3ProductionItems.some((c) => c.id === activeClipperItemId)
                              ? activeClipperItemId
                              : stage3ProductionItems[0].id,
                            stage3ProductionItems
                          );
                        }
                      }}
                    >
                      🎬 ឃ្លីបផលិត ({stage3ProductionItems.length})
                    </button>
                    <button
                      type="button"
                      className={`stage3-tab-btn ${stage3SourceTab === "channel" ? "active" : ""}`}
                      style={{ padding: "6px 6px", fontSize: "0.75rem" }}
                      onClick={() => {
                        setStage3SourceTab("channel");
                        setStage3Tab("thumbnail");
                        if (stage3ChannelItems[0]) {
                          handleSelectStage3Item(
                            stage3ChannelItems[0].id,
                            stage3ChannelItems
                          );
                        }
                      }}
                    >
                      📺 លើឆានែល ({stage3ChannelItems.length})
                    </button>
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: 700, fontSize: "0.78rem", color: "var(--muted)" }}>
                      {stage3SourceTab === "production"
                        ? "Sync ដូចផ្ទាំងទី ២"
                        : "វីដេអូលើឆានែល YouTube"}
                    </span>
                    <span style={{ fontSize: "0.74rem", color: "#fbbf24", fontWeight: 700 }}>
                      ធីក {activeStage3CheckedCount}
                    </span>
                  </div>

                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      style={{ flex: 1, fontSize: "0.74rem" }}
                      disabled={stage3Items.length <= 1}
                      onClick={() => {
                        const prevIdx =
                          (activeStage3Index - 1 + stage3Items.length) %
                          stage3Items.length;
                        handleSelectStage3Item(stage3Items[prevIdx].id);
                      }}
                    >
                      ◀ មុន
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      style={{ flex: 1, fontSize: "0.74rem" }}
                      disabled={stage3Items.length <= 1}
                      onClick={() => {
                        const nextIdx =
                          (activeStage3Index + 1) % stage3Items.length;
                        handleSelectStage3Item(stage3Items[nextIdx].id);
                      }}
                    >
                      បន្ទាប់ ▶
                    </button>
                  </div>
                </div>

                <div className="stage3-filmstrip-list">
                  {stage3Items.length === 0 ? (
                    <div
                      style={{
                        padding: "24px 12px",
                        textAlign: "center",
                        color: "var(--muted)",
                        fontSize: "0.82rem",
                      }}
                    >
                      {stage3SourceTab === "production"
                        ? "មិនទាន់មានឃ្លីបផលិតទេ។ សូមទាញវីដេអូនៅផ្ទាំងទី ១ ឬកាត់ឃ្លីបនៅផ្ទាំងទី ២។"
                        : "មិនទាន់មានវីដេអូលើឆានែលទេ។"}
                    </div>
                  ) : (
                    stage3Items.map((item, idx) => {
                      const isActive = activeStage3Item?.id === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`stage3-video-card ${isActive ? "is-active" : ""}`}
                          onClick={() => handleSelectStage3Item(item.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSelectStage3Item(item.id);
                            }
                          }}
                        >
                          <div className="stage3-mini-thumb">
                            {item.thumbnailUrl ? (
                              <Image
                                src={item.thumbnailUrl}
                                alt={item.title}
                                width={240}
                                height={135}
                                unoptimized
                                style={{
                                  width: "100%",
                                  height: "100%",
                                  objectFit: "cover",
                                  display: "block",
                                }}
                              />
                            ) : item.streamUrl ? (
                              <video
                                src={item.streamUrl}
                                muted
                                preload="metadata"
                                style={{
                                  width: "100%",
                                  height: "100%",
                                  objectFit: "cover",
                                  display: "block",
                                  pointerEvents: "none",
                                }}
                              />
                            ) : (
                              <div
                                style={{
                                  width: "100%",
                                  height: "100%",
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  color: "var(--muted)",
                                  fontSize: "0.72rem",
                                }}
                              >
                                មិនទាន់មាន Thumbnail
                              </div>
                            )}

                            <label
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                position: "absolute",
                                top: "6px",
                                left: "6px",
                                background: "rgba(9, 11, 16, 0.8)",
                                padding: "2px 6px",
                                borderRadius: "6px",
                                display: "flex",
                                alignItems: "center",
                                gap: "4px",
                                fontSize: "0.7rem",
                                cursor: "pointer",
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={item.isChecked}
                                onChange={() => {
                                  if (item.kind === "local") {
                                    setSelectedLocalIds((prev) =>
                                      prev.includes(item.id)
                                        ? prev.filter((x) => x !== item.id)
                                        : [...prev, item.id]
                                    );
                                  } else {
                                    setCheckedIds((prev) =>
                                      prev.includes(item.id)
                                        ? prev.filter((x) => x !== item.id)
                                        : [...prev, item.id]
                                    );
                                  }
                                }}
                              />
                              #{idx + 1}
                            </label>

                            <span
                              style={{
                                position: "absolute",
                                bottom: "6px",
                                right: "6px",
                                background: isActive
                                  ? "rgba(245, 158, 11, 0.92)"
                                  : "rgba(9, 11, 16, 0.78)",
                                color: isActive ? "#0b0d13" : "#cbd5e1",
                                padding: "2px 6px",
                                borderRadius: "5px",
                                fontSize: "0.68rem",
                                fontWeight: 700,
                              }}
                            >
                              {isActive ? "កំពុងកែ" : item.badge}
                            </span>
                          </div>

                          <div
                            style={{
                              fontSize: "0.8rem",
                              fontWeight: 600,
                              lineHeight: 1.35,
                              display: "-webkit-box",
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: "vertical",
                              overflow: "hidden",
                            }}
                          >
                            {item.title}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </aside>

              {/* COLUMN 2 (CENTER): LIVE 16:9 VIDEO + 100% WYSIWYG OVERLAY PREVIEW & ACTION DOCK */}
              <main className="stage3-canvas-center">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "10px",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "0.75rem", color: "#fbbf24", fontWeight: 700 }}>
                      កំពុងកែវីដេអូ {activeStage3Index >= 0 ? `#${activeStage3Index + 1}` : ""}
                    </div>
                    <div
                      style={{
                        fontSize: "0.95rem",
                        fontWeight: 700,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        maxWidth: "460px",
                      }}
                    >
                      {activeStage3Item?.title || "រូបគំរូ Thumbnail"}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <span className="studio-stat-chip">
                      {activeStage3Item?.kind === "local" && stage3Tab !== "thumbnail"
                        ? "🎯 100% WYSIWYG PNG 1:1"
                        : "1280 × 720 HD"}
                    </span>
                  </div>
                </div>

                {/* LIVE VIDEO OR INSTANT STAGE 2 MASKED CANVAS + TRANSPARENT PNG OVERLAY */}
                {activeStage3Item?.kind === "local" && stage3Tab !== "thumbnail" ? (
                  <>
                    <div
                      ref={overlayStageRef}
                      className="thumb-preview-frame"
                      style={{
                        position: "relative",
                        aspectRatio: "16 / 9",
                        width: "100%",
                        background: "#000",
                        overflow: "hidden",
                      }}
                    >
                      {showingStage3MaskedSnap && activeStage3LiveSnap ? (
                        <Image
                          src={activeStage3LiveSnap.dataUrl}
                          alt="Stage 2 Masked Canvas Preview"
                          width={1280}
                          height={720}
                          unoptimized
                          style={{
                            width: "100%",
                            height: "100%",
                            objectFit: "contain",
                            display: "block",
                            background: "#000",
                          }}
                        />
                      ) : (
                        <video
                          key={activeStage3Item.streamUrl}
                          src={activeStage3Item.streamUrl}
                          controls
                          playsInline
                          style={{
                            width: "100%",
                            height: "100%",
                            objectFit: "contain",
                            display: "block",
                            background: "#000",
                          }}
                        />
                      )}

                      {textOverlayConfig.enabled && textOverlayPreviewUrl && (
                        <Image
                          src={textOverlayPreviewUrl}
                          alt="WYSIWYG Text Overlay Preview"
                          width={1280}
                          height={720}
                          unoptimized
                          style={{
                            position: "absolute",
                            inset: 0,
                            width: "100%",
                            height: "100%",
                            objectFit: "contain",
                            pointerEvents: "none",
                            userSelect: "none",
                          }}
                        />
                      )}

                      {/* Direct Mouse-Drag Layer (leaves bottom 48px clear when native video controls are shown) */}
                      {textOverlayConfig.enabled && (
                        <div
                          title="ចាប់អូសដើម្បីផ្លាស់ទីទីតាំងអក្សរ (X/Y) ផ្ទាល់លើវីដេអូ"
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: showingStage3MaskedSnap ? 0 : "48px",
                            cursor: "grab",
                            zIndex: 4,
                          }}
                          onPointerDown={(e) => {
                            const rect = overlayStageRef.current?.getBoundingClientRect();
                            if (!rect) return;
                            e.currentTarget.setPointerCapture(e.pointerId);
                            overlayDragRef.current = {
                              active: true,
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                              startPosX: textOverlayConfig.posX,
                              startPosY: textOverlayConfig.posY,
                            };
                          }}
                          onPointerMove={(e) => {
                            if (!overlayDragRef.current.active) return;
                            const rect = overlayStageRef.current?.getBoundingClientRect();
                            if (!rect || rect.width <= 0 || rect.height <= 0) return;
                            const dxPct =
                              ((e.clientX - overlayDragRef.current.startClientX) /
                                rect.width) *
                              100;
                            const dyPct =
                              ((e.clientY - overlayDragRef.current.startClientY) /
                                rect.height) *
                              100;
                            const nextX = Math.max(
                              0,
                              Math.min(
                                100,
                                Math.round(overlayDragRef.current.startPosX + dxPct)
                              )
                            );
                            const nextY = Math.max(
                              5,
                              Math.min(
                                95,
                                Math.round(overlayDragRef.current.startPosY + dyPct)
                              )
                            );
                            updateTextOverlayConfig({ posX: nextX, posY: nextY });
                          }}
                          onPointerUp={() => {
                            overlayDragRef.current.active = false;
                          }}
                          onPointerCancel={() => {
                            overlayDragRef.current.active = false;
                          }}
                        />
                      )}
                    </div>

                    <div
                      style={{
                        fontSize: "0.78rem",
                        color: "#94a3b8",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        {showingStage3MaskedSnap && activeStage3LiveSnap?.hasEdits ? (
                          <span style={{ color: "#4ade80", fontWeight: 700 }}>
                            ✨ ផ្ទៃ Mask + រូបភាពពីផ្ទាំងទី ២ — Export រួមគ្នា Mask + អក្សរ តែ ១ ដងគត់!
                          </span>
                        ) : (
                          <span>
                            ✋ ចាប់អូសលើផ្ទៃវីដេអូដើម្បីរំកិលទីតាំងអក្សរ • 100% ដូចវីដេអូចេញមក
                          </span>
                        )}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                        {clipperOnline && (
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            style={{ padding: "2px 8px", fontSize: "0.72rem" }}
                            onClick={() => {
                              void requestClipperLiveFrame(activeStage3Item.id);
                            }}
                          >
                            🔄 ទាញ Mask ថ្មីពីផ្ទាំង ២
                          </button>
                        )}
                        {activeStage3LiveSnap?.dataUrl && (
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            style={{ padding: "2px 8px", fontSize: "0.72rem" }}
                            onClick={() => setStage3UseRawVideo((p) => !p)}
                          >
                            {showingStage3MaskedSnap ? "▶ មើលវីដេអូ (.mp4)" : "✨ មើលផ្ទៃ Mask ពីផ្ទាំង ២"}
                          </button>
                        )}
                        <span style={{ color: "#fbbf24", fontWeight: 700 }}>
                          X: {textOverlayConfig.posX}% • Y: {textOverlayConfig.posY}%
                        </span>
                        {textOverlayConfig.posY > 74 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            style={{
                              padding: "2px 8px",
                              fontSize: "0.7rem",
                              color: "#fde68a",
                              borderColor: "rgba(245, 158, 11, 0.5)",
                            }}
                            title="អក្សរនៅទាបជាង 74% អាចជាប់របារក្រហម Play/Pause លើ YouTube"
                            onClick={() => updateTextOverlayConfig({ posY: 68 })}
                          >
                            ⬆️ លើកអក្សរមក 68% (ផុតរបារ YouTube)
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Clean Bottom Action Dock for WYSIWYG Video Overlay */}
                    <div className="stage3-action-dock">
                      {/* Per-Video YouTube Thumbnail Policy Toggle (Default OFF = Use Video Itself!) */}
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "8px",
                          padding: "10px 12px",
                          borderRadius: "10px",
                          background: "rgba(15, 23, 42, 0.55)",
                          border: "1px solid rgba(148, 163, 184, 0.18)",
                        }}
                      >
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "10px",
                            fontSize: "0.84rem",
                            fontWeight: 600,
                            color: "#e2e8f0",
                            cursor: "pointer",
                          }}
                        >
                          <span>
                            🖼️ ដាក់ Thumbnail ដាច់ដោយឡែកសម្រាប់វីដេអូនេះ (សម្រាប់វីដេអូខ្លះៗ)
                          </span>
                          <input
                            type="checkbox"
                            checked={Boolean(activeStage3Item.useCustomThumbnail)}
                            onChange={(e) => {
                              mutateLocalQueueItem(activeStage3Item.id, {
                                useCustomThumbnail: e.target.checked,
                              });
                            }}
                          />
                        </label>

                        {!activeStage3Item.useCustomThumbnail ? (
                          <div style={{ fontSize: "0.76rem", color: "#4ade80" }}>
                            ✅ Default៖ YouTube នឹងប្រើផ្ទៃវីដេអូទាំងមូល (Mask + អក្សរ) ជា Thumbnail ស្វ័យប្រវត្តិ — មិនបាច់ Upload Thumbnail ដាច់ដោយឡែកទេ។
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                            <label className="btn btn-sm btn-secondary" style={{ cursor: "pointer" }}>
                              📤 Upload រូប Thumbnail ផ្ទាល់ខ្លួន
                              <input
                                type="file"
                                accept="image/*"
                                style={{ display: "none" }}
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  const reader = new FileReader();
                                  reader.onload = () => {
                                    mutateLocalQueueItem(activeStage3Item.id, {
                                      thumbnailUrl: String(reader.result),
                                      useCustomThumbnail: true,
                                    });
                                    addToast("success", "បានភ្ជាប់រូប Thumbnail ដាច់ដោយឡែកសម្រាប់វីដេអូនេះ!");
                                  };
                                  reader.readAsDataURL(file);
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              onClick={() => setStage3Tab("thumbnail")}
                            >
                              🎨 បើកផ្ទាំងរចនា Thumbnail ផ្សេង
                            </button>
                            {activeStage3Item.thumbnailUrl && (
                              <span style={{ fontSize: "0.74rem", color: "#fbbf24" }}>
                                ✓ មានរូប Thumbnail ដាច់ដោយឡែករួចហើយ
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* PHASE 2: MOBILE FEED THUMBNAIL SIMULATOR (REAL 168x94 PHONE READABILITY CHECK) */}
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "12px",
                          padding: "10px 12px",
                          borderRadius: "10px",
                          background: "rgba(15, 23, 42, 0.7)",
                          border: "1px solid rgba(99, 102, 241, 0.25)",
                          flexWrap: "wrap",
                        }}
                      >
                        <div
                          style={{
                            position: "relative",
                            width: "168px",
                            aspectRatio: "16 / 9",
                            borderRadius: "8px",
                            overflow: "hidden",
                            background: "#000",
                            flexShrink: 0,
                            border: "1px solid rgba(255,255,255,0.14)",
                          }}
                        >
                          {showingStage3MaskedSnap && activeStage3LiveSnap?.dataUrl ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={activeStage3LiveSnap.dataUrl}
                              alt="Mobile preview"
                              style={{ width: "100%", height: "100%", objectFit: "cover" }}
                            />
                          ) : (
                            <video
                              src={activeStage3Item.streamUrl}
                              muted
                              preload="metadata"
                              style={{ width: "100%", height: "100%", objectFit: "cover" }}
                            />
                          )}
                          {textOverlayConfig.enabled && textOverlayPreviewUrl && (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={textOverlayPreviewUrl}
                              alt="Overlay mobile preview"
                              style={{
                                position: "absolute",
                                inset: 0,
                                width: "100%",
                                height: "100%",
                                objectFit: "fill",
                                pointerEvents: "none",
                              }}
                            />
                          )}
                          <span
                            style={{
                              position: "absolute",
                              bottom: "4px",
                              right: "4px",
                              background: "rgba(0,0,0,0.85)",
                              color: "#fff",
                              fontSize: "0.62rem",
                              padding: "1px 4px",
                              borderRadius: "3px",
                              fontWeight: 700,
                            }}
                          >
                            10:00
                          </span>
                        </div>
                        <div style={{ flex: 1, minWidth: "180px" }}>
                          <div style={{ fontSize: "0.7rem", color: "#7dd3fc", fontWeight: 700, marginBottom: "3px" }}>
                            📱 មើលគំរូទំហំតូចលើអេក្រង់ទូរស័ព្ទ (Mobile Feed CTR Check)
                          </div>
                          <div
                            style={{
                              fontSize: "0.8rem",
                              fontWeight: 700,
                              lineHeight: 1.35,
                              display: "-webkit-box",
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: "vertical",
                              overflow: "hidden",
                              color: "#f8fafc",
                            }}
                          >
                            {activeStage3Item.title || "មិនទាន់មានចំណងជើង"}
                          </div>
                          <div style={{ fontSize: "0.7rem", marginTop: "4px", color: /#\S+/.test(activeStage3Item.title || "") ? "#fca5a5" : "#6ee7b7" }}>
                            {/#\S+/.test(activeStage3Item.title || "")
                              ? "⚠️ ចំណងជើងមាន #hashtag បែប TikTok! ចុចផ្ទាំង «✏️ ចំណងជើង & Tags» ➔ ប្រើ 1-Click SEO Rewriter"
                              : `✓ ប្រវែងចំណងជើង ${(activeStage3Item.title || "").length} តួអក្សរ • អានច្បាស់លើទូរស័ព្ទ`}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ flex: 1, minWidth: "170px" }}
                          onClick={() => handleSaveStage3DesignAndGoToStage4(false)}
                        >
                          💾 រក្សាទុកអក្សរលើវីដេអូនេះ
                        </button>

                        <button
                          type="button"
                          className="btn btn-success"
                          style={{ flex: 1.3, minWidth: "210px" }}
                          onClick={() => handleSaveStage3DesignAndGoToStage4(true)}
                        >
                          ✓ រក្សាទុក & ទៅផ្ទាំងទី ៤ (Export & Post) ➔
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    {/* Live Thumbnail Canvas Preview (Optional Separate Thumbnail or Channel Video) */}
                    <div className="thumb-preview-frame">
                      {thumbPreviewUrl ? (
                        <Image
                          src={thumbPreviewUrl}
                          alt="Thumbnail Preview"
                          width={800}
                          height={450}
                          unoptimized
                          style={{ width: "100%", height: "auto", display: "block" }}
                        />
                      ) : (
                        <span style={{ color: "var(--muted)", fontSize: "0.9rem" }}>
                          កំពុងបង្កើតរូបគំរូ...
                        </span>
                      )}
                    </div>

                    {/* Compact Image Source Toolbar */}
                    <div className="stage3-media-toolbar">
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={handleCaptureFrameFromTargetVideo}
                        disabled={isGeneratingThumb}
                      >
                        📸 ចាប់រូបពីវីដេអូ
                      </button>

                      {thumbConfig.themeId === "bhikkhu_pisey" && (
                        <label className="btn btn-sm btn-secondary" style={{ cursor: "pointer" }}>
                          🖼️ ប្ដូររូបឆ្វេង
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: "none" }}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              const reader = new FileReader();
                              reader.onload = () => {
                                updateThumbConfig({
                                  storyLeftDataUrl: String(reader.result),
                                });
                              };
                              reader.readAsDataURL(file);
                            }}
                          />
                        </label>
                      )}

                      <label className="btn btn-sm btn-secondary" style={{ cursor: "pointer" }}>
                        🧑‍🎨 {thumbConfig.themeId === "bhikkhu_pisey" ? "ប្ដូររូបស្ដាំ" : "ប្ដូររូបផ្ទៃ"}
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: "none" }}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = () => {
                              updateThumbConfig({
                                backgroundDataUrl: String(reader.result),
                              });
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                      </label>

                      {thumbConfig.backgroundDataUrl && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => updateThumbConfig({ backgroundDataUrl: null })}
                        >
                          ↺ ផ្ទៃពណ៌ AI
                        </button>
                      )}
                    </div>

                    {/* Clean Bottom Action Dock */}
                    <div className="stage3-action-dock">
                      {activeStage3Item?.kind === "local" &&
                        activeStage3Item.source === "downloads" &&
                        thumbConfig.themeId === "bhikkhu_pisey" && (
                          <label
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "8px",
                              fontSize: "0.82rem",
                              color: "#cbd5e1",
                              cursor: "pointer",
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={stage3AutoConvert16x9}
                              onChange={(e) => setStage3AutoConvert16x9(e.target.checked)}
                            />
                            បម្លែងសាច់វីដេអូ 16:9 Split-Screen ដោយស្វ័យប្រវត្តិពេលចុចបន្ត
                          </label>
                        )}

                      <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ flex: 1 }}
                          onClick={handleApplyThumbnailSingle}
                          disabled={isGeneratingThumb}
                        >
                          {isGeneratingThumb
                            ? "កំពុងរក្សាទុក..."
                            : "💾 រក្សាទុក Thumbnail ដាច់ដោយឡែកលើវីដេអូនេះ"}
                        </button>

                        <button
                          type="button"
                          className="btn btn-success"
                          style={{ flex: 1 }}
                          onClick={handleRenderStage3AndProceedToStage4}
                          disabled={isConverting16x9}
                        >
                          {isConverting16x9
                            ? "⏳ កំពុងដំណើរការ..."
                            : "បន្តទៅដំណាក់កាលទី ៤ (បង្ហោះ) ➔"}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </main>

              {/* COLUMN 3 (RIGHT): TABBED INSPECTOR */}
              <aside className="stage3-inspector">
                <div className="stage3-tabs">
                  {stage3SourceTab === "production" && (
                    <button
                      type="button"
                      className={`stage3-tab-btn ${stage3Tab === "overlay" ? "active" : ""}`}
                      onClick={() => setStage3Tab("overlay")}
                    >
                      🔤 អក្សរលើវីដេអូ
                    </button>
                  )}
                  <button
                    type="button"
                    className={`stage3-tab-btn ${stage3Tab === "thumbnail" ? "active" : ""}`}
                    onClick={() => setStage3Tab("thumbnail")}
                  >
                    🖼️ Thumbnail ផ្សេង
                  </button>
                  <button
                    type="button"
                    className={`stage3-tab-btn ${stage3Tab === "metadata" ? "active" : ""}`}
                    onClick={() => setStage3Tab("metadata")}
                  >
                    ✏️ ចំណងជើង & Tags
                  </button>
                </div>

                {/* TAB 0: 100% WYSIWYG VIDEO TEXT OVERLAY DESIGNER */}
                {stage3Tab === "overlay" && stage3SourceTab === "production" && (
                  <div className="stage3-inspector-body">
                    <label className="studio-toggle-row">
                      <span style={{ fontWeight: 700 }}>បើកដាក់អក្សរលើវីដេអូ (PNG 1:1)</span>
                      <input
                        type="checkbox"
                        checked={textOverlayConfig.enabled}
                        onChange={(e) =>
                          updateTextOverlayConfig({ enabled: e.target.checked })
                        }
                      />
                    </label>

                    <label className="studio-toggle-row">
                      <span style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                        🌑 ស្រមោលងងឹតក្រោមអក្សរ (Auto Dark Scrim — បង្កើន CTR)
                      </span>
                      <input
                        type="checkbox"
                        checked={Boolean(textOverlayConfig.darkScrimEnabled)}
                        onChange={(e) =>
                          updateTextOverlayConfig({ darkScrimEnabled: e.target.checked })
                        }
                      />
                    </label>

                    {/* Quick Style Presets */}
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        style={{ fontSize: "0.74rem" }}
                        onClick={() => {
                          const hook = extractShortDharmaHookLines(
                            activeStage3Item?.title || ""
                          );
                          updateTextOverlayConfig({
                            enabled: true,
                            fontId: "moul",
                            posX: 5,
                            posY: 66,
                            align: "left",
                            lineSpacing: 1.45,
                            shadowEnabled: true,
                            shadowColor: "#000000",
                            shadowBlur: 14,
                            shadowOffsetX: 0,
                            shadowOffsetY: 6,
                            lines: [
                              {
                                id: "line_1",
                                text: hook.line1,
                                color: "#38f814",
                                strokeColor: "#000000",
                                strokeWidth: 18,
                                fontSize: 82,
                                offsetX: 0,
                              },
                              {
                                id: "line_2",
                                text: hook.line2,
                                color: "#0038ff",
                                strokeColor: "#ffffff",
                                strokeWidth: 18,
                                fontSize: 82,
                                offsetX: 90,
                              },
                            ],
                          });
                        }}
                      >
                        🙏 ស្ទីលព្រះភិក្ខុពិសី
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        style={{ fontSize: "0.74rem" }}
                        onClick={() =>
                          updateTextOverlayConfig((prev) => ({
                            ...prev,
                            enabled: true,
                            fontId: "moul",
                            lines: prev.lines.map((l, idx) => ({
                              ...l,
                              color: idx === 0 ? "#fde047" : "#ffffff",
                              strokeColor: "#1a0900",
                              strokeWidth: 18,
                            })),
                          }))
                        }
                      >
                        🏆 មាសខ្មែរ
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        style={{ fontSize: "0.74rem" }}
                        onClick={() =>
                          updateTextOverlayConfig((prev) => ({
                            ...prev,
                            enabled: true,
                            fontId: "koulen",
                            lines: prev.lines.map((l, idx) => ({
                              ...l,
                              color: idx === 0 ? "#facc15" : "#ffffff",
                              strokeColor: idx === 0 ? "#000000" : "#b91c1c",
                              strokeWidth: 16,
                            })),
                          }))
                        }
                      >
                        🔥 ព័ត៌មានក្ដៅ
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        style={{ fontSize: "0.74rem" }}
                        onClick={() => {
                          const hook = extractShortDharmaHookLines(
                            activeStage3Item?.title || ""
                          );
                          updateTextOverlayConfig((prev) => ({
                            ...prev,
                            enabled: true,
                            lines: prev.lines.map((l, idx) =>
                              idx === 0
                                ? { ...l, text: hook.line1 }
                                : idx === 1
                                  ? { ...l, text: hook.line2 }
                                  : l
                            ),
                          }));
                        }}
                      >
                        ✨ ទាញពីចំណងជើង
                      </button>
                    </div>

                    <div className="studio-divider" />

                    {/* Font Family & Alignment */}
                    <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: "8px" }}>
                      <div>
                        <div className="studio-field-label">
                          <span>ពុម្ពអក្សរខ្មែរ (Font)</span>
                        </div>
                        <select
                          className="input-field"
                          value={textOverlayConfig.fontId}
                          onChange={(e) =>
                            updateTextOverlayConfig({
                              fontId: e.target.value as VideoTextFontId,
                            })
                          }
                        >
                          {Object.entries(VIDEO_TEXT_FONTS).map(([fid, meta]) => (
                            <option key={fid} value={fid}>
                              {meta.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <div className="studio-field-label">
                          <span>តម្រឹមជួរ</span>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "4px" }}>
                          {(
                            [
                              ["left", "ឆ្វេង"],
                              ["center", "កណ្តាល"],
                              ["right", "ស្ដាំ"],
                            ] as Array<[VideoTextAlign, string]>
                          ).map(([al, lbl]) => (
                            <button
                              key={al}
                              type="button"
                              className={`btn btn-sm ${
                                textOverlayConfig.align === al
                                  ? "btn-primary"
                                  : "btn-secondary"
                              }`}
                              style={{ padding: "6px 2px", fontSize: "0.7rem" }}
                              onClick={() => updateTextOverlayConfig({ align: al })}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="studio-divider" />

                    {/* Multi-Line Editor */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                      <div className="studio-field-label">
                        <span>អក្សរតាមជួរ ({textOverlayConfig.lines.length} ជួរ)</span>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          style={{ padding: "2px 8px", fontSize: "0.72rem" }}
                          onClick={addOverlayLine}
                        >
                          + បន្ថែមជួរ
                        </button>
                      </div>

                      {textOverlayConfig.lines.map((line, lineIdx) => (
                        <div
                          key={line.id}
                          style={{
                            padding: "10px",
                            borderRadius: "10px",
                            background: "rgba(15, 23, 42, 0.55)",
                            border: "1px solid rgba(148, 163, 184, 0.16)",
                            display: "flex",
                            flexDirection: "column",
                            gap: "8px",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              fontSize: "0.74rem",
                              color: "#cbd5e1",
                              fontWeight: 700,
                            }}
                          >
                            <span>ជួរទី {lineIdx + 1}</span>
                            {textOverlayConfig.lines.length > 1 && (
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                style={{ padding: "1px 7px", fontSize: "0.68rem" }}
                                onClick={() => removeOverlayLine(line.id)}
                              >
                                ✕ លុប
                              </button>
                            )}
                          </div>

                          <div className="studio-input-row">
                            <input
                              type="text"
                              className="input-field"
                              placeholder={`វាយអក្សរជួរទី ${lineIdx + 1}...`}
                              value={line.text}
                              onChange={(e) =>
                                updateOverlayLine(line.id, { text: e.target.value })
                              }
                            />
                            <input
                              type="color"
                              className="studio-color-chip"
                              title="ពណ៌អក្សរ (Fill)"
                              value={line.color}
                              onChange={(e) =>
                                updateOverlayLine(line.id, { color: e.target.value })
                              }
                            />
                            <input
                              type="color"
                              className="studio-color-chip"
                              title="ពណ៌គែម (Stroke)"
                              value={line.strokeColor}
                              onChange={(e) =>
                                updateOverlayLine(line.id, { strokeColor: e.target.value })
                              }
                            />
                          </div>

                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "1fr 1fr 1fr",
                              gap: "6px",
                              fontSize: "0.7rem",
                              color: "#94a3b8",
                            }}
                          >
                            <label style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                              <span>ទំហំ: {line.fontSize}px</span>
                              <input
                                type="range"
                                min={28}
                                max={145}
                                value={line.fontSize}
                                onChange={(e) =>
                                  updateOverlayLine(line.id, {
                                    fontSize: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                            <label style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                              <span>គែម: {line.strokeWidth}px</span>
                              <input
                                type="range"
                                min={0}
                                max={36}
                                value={line.strokeWidth}
                                onChange={(e) =>
                                  updateOverlayLine(line.id, {
                                    strokeWidth: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                            <label style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                              <span>រំកិល X: {line.offsetX}</span>
                              <input
                                type="range"
                                min={-300}
                                max={300}
                                step={5}
                                value={line.offsetX}
                                onChange={(e) =>
                                  updateOverlayLine(line.id, {
                                    offsetX: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="studio-divider" />

                    {/* Position & Line Spacing */}
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr 1fr",
                        gap: "8px",
                        fontSize: "0.72rem",
                        color: "#cbd5e1",
                      }}
                    >
                      <label style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                        <span>ទីតាំង X: {textOverlayConfig.posX}%</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={textOverlayConfig.posX}
                          onChange={(e) =>
                            updateTextOverlayConfig({ posX: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                        <span>ទីតាំង Y: {textOverlayConfig.posY}%</span>
                        <input
                          type="range"
                          min={5}
                          max={95}
                          value={textOverlayConfig.posY}
                          onChange={(e) =>
                            updateTextOverlayConfig({ posY: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                        <span>គម្លាតជួរ: {textOverlayConfig.lineSpacing.toFixed(2)}</span>
                        <input
                          type="range"
                          min={0.85}
                          max={2.1}
                          step={0.05}
                          value={textOverlayConfig.lineSpacing}
                          onChange={(e) =>
                            updateTextOverlayConfig({
                              lineSpacing: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                    </div>

                    <div className="studio-divider" />

                    {/* Shadow Controls */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                        }}
                      >
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            fontSize: "0.82rem",
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={textOverlayConfig.shadowEnabled}
                            onChange={(e) =>
                              updateTextOverlayConfig({ shadowEnabled: e.target.checked })
                            }
                          />
                          <span>ស្រមោលអក្សរ (Shadow)</span>
                        </label>
                        {textOverlayConfig.shadowEnabled && (
                          <input
                            type="color"
                            className="studio-color-chip"
                            title="ពណ៌ស្រមោល"
                            value={textOverlayConfig.shadowColor}
                            onChange={(e) =>
                              updateTextOverlayConfig({ shadowColor: e.target.value })
                            }
                          />
                        )}
                      </div>

                      {textOverlayConfig.shadowEnabled && (
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "1fr 1fr 1fr",
                            gap: "8px",
                            fontSize: "0.72rem",
                            color: "#cbd5e1",
                          }}
                        >
                          <label style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                            <span>ព្រាល: {textOverlayConfig.shadowBlur}</span>
                            <input
                              type="range"
                              min={0}
                              max={36}
                              value={textOverlayConfig.shadowBlur}
                              onChange={(e) =>
                                updateTextOverlayConfig({
                                  shadowBlur: Number(e.target.value),
                                })
                              }
                            />
                          </label>
                          <label style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                            <span>Shadow X: {textOverlayConfig.shadowOffsetX}</span>
                            <input
                              type="range"
                              min={-25}
                              max={25}
                              value={textOverlayConfig.shadowOffsetX}
                              onChange={(e) =>
                                updateTextOverlayConfig({
                                  shadowOffsetX: Number(e.target.value),
                                })
                              }
                            />
                          </label>
                          <label style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                            <span>Shadow Y: {textOverlayConfig.shadowOffsetY}</span>
                            <input
                              type="range"
                              min={-25}
                              max={25}
                              value={textOverlayConfig.shadowOffsetY}
                              onChange={(e) =>
                                updateTextOverlayConfig({
                                  shadowOffsetY: Number(e.target.value),
                                })
                              }
                            />
                          </label>
                        </div>
                      )}
                    </div>

                    <div className="studio-divider" />

                    {/* Episode Badge & Khmer Golden Border */}
                    <div>
                      <div className="studio-field-label">
                        <span>ស្លាកលេខភាគ (ស្រេចចិត្ត)</span>
                      </div>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="ឧ. ភាគ ០១"
                        value={textOverlayConfig.episodeBadge}
                        onChange={(e) =>
                          updateTextOverlayConfig({ episodeBadge: e.target.value })
                        }
                      />
                    </div>

                    <label className="studio-toggle-row">
                      <span>ដាក់ស៊ុមមាសក្បាច់ខ្មែរលើវីដេអូ</span>
                      <input
                        type="checkbox"
                        checked={textOverlayConfig.showKhmerBorder}
                        onChange={(e) =>
                          updateTextOverlayConfig({ showKhmerBorder: e.target.checked })
                        }
                      />
                    </label>
                  </div>
                )}

                {/* TAB 1: OPTIONAL SEPARATE THUMBNAIL DESIGNER */}
                {stage3Tab === "thumbnail" && (
                  <div className="stage3-inspector-body">
                    {/* Visual Theme Swatch Cards */}
                    <div>
                      <div className="studio-field-label">
                        <span>ជ្រើសរើសស្ទីល Thumbnail</span>
                      </div>
                      <div className="theme-swatch-grid">
                        {Object.entries(THUMBNAIL_THEMES).map(([id, th]) => {
                          const selected = thumbConfig.themeId === id;
                          const shortName = th.label.split("(")[0].trim();
                          return (
                            <button
                              key={id}
                              type="button"
                              className={`theme-swatch-card ${selected ? "active" : ""}`}
                              onClick={() =>
                                updateThumbConfig({
                                  themeId: id as ThumbnailThemeId,
                                  textColor: th.textColor,
                                  line2Color: th.line2Color,
                                  accentColor: th.accentColor,
                                })
                              }
                            >
                              <span
                                className="theme-swatch-dot"
                                style={{
                                  background: `linear-gradient(135deg, ${th.gradStart}, ${th.textColor})`,
                                }}
                              />
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {shortName}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="studio-divider" />

                    {/* Line 1 Text + Color */}
                    <div>
                      <div className="studio-field-label">
                        <span>អក្សរបន្ទាត់ទី ១ (ធំ)</span>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          style={{ padding: "2px 8px", fontSize: "0.72rem" }}
                          onClick={() => {
                            const lines = extractShortDharmaHookLines(
                              activeStage3Item?.title || ""
                            );
                            updateThumbConfig({
                              headline: lines.line1,
                              subheadline: lines.line2,
                            });
                          }}
                        >
                          ✨ កាត់ខ្លីស្វ័យប្រវត្តិ
                        </button>
                      </div>
                      <div className="studio-input-row">
                        <input
                          type="text"
                          className="input-field"
                          placeholder="វាយអក្សរជួរទី ១..."
                          value={thumbConfig.headline}
                          onChange={(e) =>
                            updateThumbConfig({ headline: e.target.value })
                          }
                        />
                        <input
                          type="color"
                          className="studio-color-chip"
                          title="ពណ៌អក្សរបន្ទាត់ទី ១"
                          value={thumbConfig.textColor}
                          onChange={(e) =>
                            updateThumbConfig({ textColor: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    {/* Line 2 Text + Color */}
                    <div>
                      <div className="studio-field-label">
                        <span>អក្សរបន្ទាត់ទី ២</span>
                      </div>
                      <div className="studio-input-row">
                        <input
                          type="text"
                          className="input-field"
                          placeholder="វាយអក្សរជួរទី ២..."
                          value={thumbConfig.subheadline}
                          onChange={(e) =>
                            updateThumbConfig({ subheadline: e.target.value })
                          }
                        />
                        <input
                          type="color"
                          className="studio-color-chip"
                          title="ពណ៌អក្សរបន្ទាត់ទី ២"
                          value={thumbConfig.line2Color || "#0038ff"}
                          onChange={(e) =>
                            updateThumbConfig({ line2Color: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    {/* Episode Badge */}
                    <div>
                      <div className="studio-field-label">
                        <span>ស្លាកលេខភាគ (ដាក់ឬមិនដាក់ក៏បាន)</span>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          style={{ padding: "2px 8px", fontSize: "0.7rem" }}
                          onClick={() =>
                            updateThumbConfig({
                              episodeBadge: thumbConfig.episodeBadge
                                ? ""
                                : "ភាគ {0n}",
                            })
                          }
                        >
                          {thumbConfig.episodeBadge ? "លុបស្លាក" : "+ លេខភាគស្វ័យប្រវត្តិ"}
                        </button>
                      </div>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="ឧ. ភាគ ០១"
                        value={thumbConfig.episodeBadge}
                        onChange={(e) =>
                          updateThumbConfig({ episodeBadge: e.target.value })
                        }
                      />
                    </div>

                    {/* Golden Khmer Border Toggle */}
                    <label className="studio-toggle-row">
                      <span>ដាក់ស៊ុមមាសក្បាច់ខ្មែរ</span>
                      <input
                        type="checkbox"
                        checked={thumbConfig.showKhmerBorder}
                        onChange={(e) =>
                          updateThumbConfig({ showKhmerBorder: e.target.checked })
                        }
                      />
                    </label>

                    <div className="studio-divider" />

                    {/* Optional Bulk Apply Thumbnail */}
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ width: "100%" }}
                      onClick={handleBulkGenerateThumbnails}
                      disabled={isGeneratingThumb || activeStage3CheckedCount === 0}
                    >
                      ⚡ បង្កើតដាក់គ្រប់វីដេអូដែលបានធីក ({activeStage3CheckedCount})
                    </button>
                  </div>
                )}

                {/* TAB 2: TITLE, DESCRIPTION & TAGS (SINGLE VS BULK) */}
                {stage3Tab === "metadata" && (
                  <div className="stage3-inspector-body">
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
                      <button
                        type="button"
                        className={`pill-btn ${stage3MetaMode === "single" ? "active" : ""}`}
                        onClick={() => setStage3MetaMode("single")}
                      >
                        កែវីដេអូនេះ (១)
                      </button>
                      <button
                        type="button"
                        className={`pill-btn ${stage3MetaMode === "bulk" ? "active" : ""}`}
                        onClick={() => setStage3MetaMode("bulk")}
                      >
                        កែរួមគ្នា ({activeStage3CheckedCount})
                      </button>
                    </div>

                    {stage3MetaMode === "single" ? (
                      activeStage3Item ? (
                        <>
                          {/* PHASE 2: 1-CLICK YOUTUBE SEO REWRITER */}
                          <div
                            style={{
                              padding: "10px",
                              borderRadius: "10px",
                              background: "rgba(99, 102, 241, 0.12)",
                              border: "1px solid rgba(99, 102, 241, 0.35)",
                              display: "flex",
                              flexDirection: "column",
                              gap: "8px",
                            }}
                          >
                            <button
                              type="button"
                              className="btn btn-sm studio-btn-amber"
                              style={{ width: "100%" }}
                              disabled={loadingSeoRewrite}
                              onClick={async () => {
                                setLoadingSeoRewrite(true);
                                try {
                                  const chName =
                                    studioBrowser.channelName ||
                                    activeChannel?.title ||
                                    "";
                                  const res = await fetch("/api/youtube/growth", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({
                                      action: "rewrite_seo",
                                      rawTitle: activeStage3Item.title,
                                      channelName: chName,
                                      niche: channelBoostStrategy.niche,
                                    }),
                                  });
                                  const data = await res.json();
                                  if (!res.ok || !data.seo) {
                                    throw new Error(data.error || "SEO Rewrite failed");
                                  }
                                  const seo = data.seo as SeoRewritePackage;
                                  setSeoRewritePkg(seo);
                                  const bestTitle = seo.titleOptions[0]?.title || activeStage3Item.title;
                                  if (activeStage3Item.kind === "local") {
                                    mutateLocalQueueItem(activeStage3Item.id, {
                                      title: bestTitle,
                                      description: seo.description,
                                      tags: seo.tags,
                                    });
                                  } else {
                                    mutateVideoChange(activeStage3Item.id, {
                                      title: bestTitle,
                                      description: seo.description,
                                      tags: seo.tags,
                                    });
                                  }
                                  if (seo.pinnedComments[0]) {
                                    setChannelBoostStrategy((prev) => ({
                                      ...prev,
                                      defaultPinnedComment: seo.pinnedComments[0],
                                    }));
                                  }
                                  addToast(
                                    "success",
                                    "✨ បានបំប្លែង Title + Description + Chapters + Tags + Pinned Comment ស្ដង់ដារ YouTube ជោគជ័យ!"
                                  );
                                } catch (err: unknown) {
                                  addToast(
                                    "error",
                                    err instanceof Error ? err.message : "SEO Rewrite failed"
                                  );
                                } finally {
                                  setLoadingSeoRewrite(false);
                                }
                              }}
                            >
                              {loadingSeoRewrite
                                ? "⏳ កំពុងបង្កើត YouTube SEO..."
                                : "✨ បំប្លែងជា YouTube SEO (Title + Desc + Tags + Comment)"}
                            </button>

                            {seoRewritePkg && (
                              <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                                <div style={{ fontSize: "0.72rem", color: "#a5b4fc", fontWeight: 700 }}>
                                  ជ្រើសរើសជម្រើសចំណងជើង High-CTR (ចុចដើម្បីដាក់ភ្លាម)៖
                                </div>
                                {seoRewritePkg.titleOptions.map((opt, i) => (
                                  <button
                                    key={i}
                                    type="button"
                                    className="btn btn-sm btn-secondary"
                                    style={{
                                      textAlign: "left",
                                      fontSize: "0.73rem",
                                      padding: "6px 8px",
                                      whiteSpace: "normal",
                                      lineHeight: 1.35,
                                    }}
                                    onClick={() => {
                                      if (activeStage3Item.kind === "local") {
                                        mutateLocalQueueItem(activeStage3Item.id, {
                                          title: opt.title,
                                        });
                                      } else {
                                        mutateVideoChange(activeStage3Item.id, {
                                          title: opt.title,
                                        });
                                      }
                                      addToast("success", "បានប្ដូរចំណងជើងថ្មីរួចរាល់!");
                                    }}
                                  >
                                    <div style={{ fontWeight: 700, color: "#fbbf24" }}>{opt.style}</div>
                                    <div>{opt.title}</div>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          <div>
                            <div className="studio-field-label">
                              <span>ចំណងជើងវីដេអូ</span>
                              <span style={{ fontSize: "0.72rem", color: "var(--muted)" }}>
                                {activeStage3Item.title.length}/100
                              </span>
                            </div>
                            <input
                              type="text"
                              className="input-field"
                              value={activeStage3Item.title}
                              onChange={(e) => {
                                const val = e.target.value.slice(0, 100);
                                if (activeStage3Item.kind === "local") {
                                  mutateLocalQueueItem(activeStage3Item.id, {
                                    title: val,
                                  });
                                } else {
                                  mutateVideoChange(activeStage3Item.id, {
                                    title: val,
                                  });
                                }
                              }}
                            />
                          </div>

                          <div>
                            <div className="studio-field-label">
                              <span>ពិពណ៌នា (Description)</span>
                            </div>
                            <textarea
                              rows={5}
                              className="textarea-field"
                              value={activeStage3Item.description}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (activeStage3Item.kind === "local") {
                                  mutateLocalQueueItem(activeStage3Item.id, {
                                    description: val,
                                  });
                                } else {
                                  mutateVideoChange(activeStage3Item.id, {
                                    description: val,
                                  });
                                }
                              }}
                            />
                          </div>

                          <div>
                            <div className="studio-field-label">
                              <span>Tags (ខណ្ឌដោយសញ្ញាក្បៀស)</span>
                            </div>
                            <input
                              type="text"
                              className="input-field"
                              value={activeStage3Item.tags.join(", ")}
                              onChange={(e) => {
                                const nextTags = e.target.value
                                  .split(",")
                                  .map((t) => t.trim())
                                  .filter(Boolean);
                                if (activeStage3Item.kind === "local") {
                                  mutateLocalQueueItem(activeStage3Item.id, {
                                    tags: nextTags,
                                  });
                                } else {
                                  mutateVideoChange(activeStage3Item.id, {
                                    tags: nextTags,
                                  });
                                }
                              }}
                            />
                          </div>

                          <div
                            style={{
                              fontSize: "0.78rem",
                              color: "#34d399",
                              background: "rgba(16, 185, 129, 0.1)",
                              border: "1px solid rgba(16, 185, 129, 0.25)",
                              padding: "8px 10px",
                              borderRadius: "8px",
                            }}
                          >
                            ✓ ការកែសម្រួលលើវីដេអូនេះត្រូវបានរក្សាទុកដោយស្វ័យប្រវត្តិ
                          </div>
                        </>
                      ) : (
                        <div style={{ color: "var(--muted)", fontSize: "0.84rem" }}>
                          សូមជ្រើសវីដេអូមួយពីបញ្ជីខាងឆ្វេង។
                        </div>
                      )
                    ) : (
                      <>
                        <div>
                          <div className="studio-field-label">
                            <span>របៀបបន្ថែមចំណងជើងរួម</span>
                          </div>
                          <select
                            className="select-field"
                            value={bulkMetaConfig.titleMode}
                            onChange={(e) =>
                              setBulkMetaConfig((p) => ({
                                ...p,
                                titleMode: e.target.value as BulkMetadataConfig["titleMode"],
                              }))
                            }
                          >
                            <option value="suffix">បន្ថែមពីក្រោយចំណងជើង</option>
                            <option value="prefix">បន្ថែមពីមុខចំណងជើង</option>
                            <option value="replace">ជំនួសពាក្យក្នុងចំណងជើង</option>
                            <option value="none">មិនកែចំណងជើង</option>
                          </select>
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "1fr 84px", gap: "8px" }}>
                          <div>
                            <div className="studio-field-label">
                              <span>ពាក្យបន្ថែម</span>
                            </div>
                            <input
                              type="text"
                              className="input-field"
                              value={bulkMetaConfig.titleText}
                              onChange={(e) =>
                                setBulkMetaConfig((p) => ({ ...p, titleText: e.target.value }))
                              }
                            />
                          </div>
                          <div>
                            <div className="studio-field-label">
                              <span>លេខផ្ដើម</span>
                            </div>
                            <input
                              type="number"
                              min={1}
                              className="input-field"
                              value={bulkMetaConfig.startNumber}
                              onChange={(e) =>
                                setBulkMetaConfig((p) => ({
                                  ...p,
                                  startNumber: Math.max(1, Number(e.target.value) || 1),
                                }))
                              }
                            />
                          </div>
                        </div>

                        <div>
                          <div className="studio-field-label">
                            <span>បន្ថែម Tags រួម</span>
                          </div>
                          <input
                            type="text"
                            className="input-field"
                            value={bulkMetaConfig.tagsToAdd}
                            onChange={(e) =>
                              setBulkMetaConfig((p) => ({ ...p, tagsToAdd: e.target.value }))
                            }
                          />
                        </div>

                        <div>
                          <div className="studio-field-label">
                            <span>បន្ថែម Description រួម</span>
                          </div>
                          <textarea
                            rows={3}
                            className="textarea-field"
                            value={bulkMetaConfig.descriptionText}
                            onChange={(e) =>
                              setBulkMetaConfig((p) => ({
                                ...p,
                                descriptionText: e.target.value,
                              }))
                            }
                          />
                        </div>

                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ width: "100%" }}
                          onClick={handleApplyBulkMetadataAll}
                        >
                          អនុវត្តលើវីដេអូដែលបានធីក ({activeStage3CheckedCount})
                        </button>
                      </>
                    )}
                  </div>
                )}
              </aside>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* STAGE 5: GROWTH INTELLIGENCE STUDIO (AUDIT, COMPETITOR SPY, STRATEGY) */}
      {/* ===================================================================== */}
      {activeStage === 5 && (
        <GrowthStudioPanel
          channels={(() => {
            const list: GrowthStudioChannelOption[] = [];
            const seen = new Set<string>();
            for (const p of studioBrowser.profiles || []) {
              if (p.channelId && !seen.has(p.channelId)) {
                seen.add(p.channelId);
                list.push({
                  channelId: p.channelId,
                  channelName: p.channelName || p.label,
                  profileId: p.id,
                  avatarUrl: p.channelAvatarUrl,
                });
              }
              for (const bc of p.brandChannels || []) {
                if (bc.channelId && !seen.has(bc.channelId)) {
                  seen.add(bc.channelId);
                  list.push({
                    channelId: bc.channelId,
                    channelName: bc.channelName,
                    profileId: p.id,
                    avatarUrl: bc.channelAvatarUrl,
                  });
                }
              }
            }
            for (const vc of channelsList) {
              if (vc.id && !seen.has(vc.id)) {
                seen.add(vc.id);
                list.push({
                  channelId: vc.id,
                  channelName: vc.title,
                  avatarUrl: vc.thumbnailUrl,
                });
              }
            }
            return list;
          })()}
          activeChannelId={
            studioBrowser.channelId ||
            selectedChannelId ||
            studioBrowser.profiles?.find((p) => p.channelId)?.channelId ||
            ""
          }
          activeProfileId={activeChromeProfileId}
          onApplyStrategyToStage4={(strat) =>
            setChannelBoostStrategy((prev) =>
              prev.niche === strat.niche &&
              prev.defaultPlaylistName === strat.defaultPlaylistName &&
              prev.defaultPinnedComment === strat.defaultPinnedComment &&
              prev.autoImportEndScreen === strat.autoImportEndScreen
                ? prev
                : strat
            )
          }
          onUseTopicInspiration={(title) => {
            if (activeStage3Item) {
              if (activeStage3Item.kind === "local") {
                mutateLocalQueueItem(activeStage3Item.id, { title });
              } else {
                mutateVideoChange(activeStage3Item.id, { title });
              }
              setActiveStage(3);
              setStage3Tab("metadata");
              addToast("success", "✨ បានយកគំរូចំណងជើងចូលផ្ទាំងទី ៣ — ចុច 1-Click SEO Rewriter ដើម្បីកែសម្រួលបន្ថែម!");
            } else {
              navigator.clipboard?.writeText(title).catch(() => {});
              addToast("info", `📋 បានចម្លងគំរូចំណងជើង "${title}" ចូល Clipboard ហើយ!`);
            }
          }}
          onToast={addToast}
        />
      )}

      {/* ===================================================================== */}
      {/* STAGE 4: POST (PRIVATE / PUBLIC / DRAFT / SMART AUTO-SCHEDULE)        */}
      {/* ===================================================================== */}
      {activeStage === 4 && (
        <div className="animate-fade-in" style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          {/* Stage 4 Master Control Panel */}
          <div className="studio-surface" style={{ padding: "22px" }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
                marginBottom: "16px",
                paddingBottom: "14px",
                borderBottom: "1px solid var(--studio-border)",
              }}
            >
              <div>
                <h2 className="studio-section-title">
                  ដំណាក់កាលទី ៤៖ បង្ហោះ និងកំណត់ម៉ោងស្វ័យប្រវត្តិ
                </h2>
                <p className="studio-section-sub">
                  ឆានែលគោលដៅ៖{" "}
                  <strong style={{ color: "#fbbf24" }}>
                    {activeChannel?.title || "YouTube Channel"}
                  </strong>
                </p>
              </div>

              {/* 4 POST MODES PILL SELECTOR */}
              <div className="pill-bar">
                <button
                  type="button"
                  className={`pill-btn ${postMode === "draft" ? "active" : ""}`}
                  onClick={() => setPostMode("draft")}
                >
                  🔒 1. Private / Draft
                </button>
                <button
                  type="button"
                  className={`pill-btn ${postMode === "public" ? "active" : ""}`}
                  onClick={() => setPostMode("public")}
                >
                  🌐 2. Public Now
                </button>
                <button
                  type="button"
                  className={`pill-btn ${postMode === "unlisted" ? "active" : ""}`}
                  onClick={() => setPostMode("unlisted")}
                >
                  🔗 3. Unlisted
                </button>
                <button
                  type="button"
                  className={`pill-btn ${postMode === "schedule" ? "active" : ""}`}
                  onClick={() => setPostMode("schedule")}
                >
                  🕒 4. Smart Auto-Schedule
                </button>
              </div>
            </div>

            {/* Smart Schedule Config (Shown when postMode === 'schedule') */}
            {postMode === "schedule" && (
              <div
                style={{
                  padding: "16px",
                  borderRadius: "12px",
                  background: "rgba(0,0,0,0.25)",
                  border: "1px solid var(--border)",
                  marginBottom: "14px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "14px",
                }}
              >
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                    gap: "12px",
                  }}
                >
                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: "0.78rem",
                        color: "var(--muted)",
                        marginBottom: "4px",
                      }}
                    >
                      របៀបកំណត់ម៉ោងស្វ័យប្រវត្តិ
                    </label>
                    <select
                      className="select-field"
                      value={autoConfig.mode}
                      onChange={(e) =>
                        setAutoConfig((p) => ({
                          ...p,
                          mode: e.target.value as AutoScheduleConfig["mode"],
                        }))
                      }
                    >
                      <option value="daily_slots">
                        ម៉ោងប្រចាំថ្ងៃ (Daily Time Slots ឧ. 09:00, 18:00)
                      </option>
                      <option value="interval">
                        គម្លាតម៉ោង/ថ្ងៃថេរ (Every N Hours / Days)
                      </option>
                    </select>
                  </div>

                  <div>
                    <label
                      style={{
                        display: "block",
                        fontSize: "0.78rem",
                        color: "var(--muted)",
                        marginBottom: "4px",
                      }}
                    >
                      ថ្ងៃ និងម៉ោងចាប់ផ្ដើមដំបូង
                    </label>
                    <input
                      type="datetime-local"
                      className="input-field"
                      value={autoConfig.startDateLocal}
                      onChange={(e) =>
                        setAutoConfig((p) => ({
                          ...p,
                          startDateLocal: e.target.value,
                        }))
                      }
                    />
                  </div>

                  {autoConfig.mode === "daily_slots" ? (
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: "0.78rem",
                          color: "var(--muted)",
                          marginBottom: "4px",
                        }}
                      >
                        ម៉ោងផុសប្រចាំថ្ងៃ (HH:mm)
                      </label>
                      <input
                        type="text"
                        className="input-field"
                        value={dailySlotsInput}
                        onChange={(e) => setDailySlotsInput(e.target.value)}
                      />
                    </div>
                  ) : (
                    <div style={{ display: "flex", gap: "8px" }}>
                      <div style={{ flex: 1 }}>
                        <label
                          style={{
                            display: "block",
                            fontSize: "0.78rem",
                            color: "var(--muted)",
                            marginBottom: "4px",
                          }}
                        >
                          រៀងរាល់
                        </label>
                        <input
                          type="number"
                          min={1}
                          className="input-field"
                          value={autoConfig.intervalValue}
                          onChange={(e) =>
                            setAutoConfig((p) => ({
                              ...p,
                              intervalValue: Math.max(1, Number(e.target.value) || 1),
                            }))
                          }
                        />
                      </div>
                      <div style={{ flex: 1 }}>
                        <label
                          style={{
                            display: "block",
                            fontSize: "0.78rem",
                            color: "var(--muted)",
                            marginBottom: "4px",
                          }}
                        >
                          ឯកតា
                        </label>
                        <select
                          className="select-field"
                          value={autoConfig.intervalUnit}
                          onChange={(e) =>
                            setAutoConfig((p) => ({
                              ...p,
                              intervalUnit: e.target.value as "hours" | "days",
                            }))
                          }
                        >
                          <option value="hours">ម៉ោង (Hours)</option>
                          <option value="days">ថ្ងៃ (Days)</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                    ថ្ងៃត្រូវផុស៖
                  </span>
                  {DAY_NAMES.map((dName, idx) => {
                    const active = autoConfig.activeDaysOfWeek.includes(idx);
                    return (
                      <button
                        key={dName}
                        type="button"
                        className={`pill-btn ${active ? "active" : ""}`}
                        style={{ padding: "3px 9px", fontSize: "0.75rem" }}
                        onClick={() =>
                          setAutoConfig((prev) => {
                            const exists = prev.activeDaysOfWeek.includes(idx);
                            const next = exists
                              ? prev.activeDaysOfWeek.filter((d) => d !== idx)
                              : [...prev.activeDaysOfWeek, idx].sort();
                            return {
                              ...prev,
                              activeDaysOfWeek: next.length > 0 ? next : [idx],
                            };
                          })
                        }
                      >
                        {dName}
                      </button>
                    );
                  })}
                </div>

                {/* PHASE 3: NICHE PRIME-TIME PRESETS (CAMBODIA UTC+7 PEAK VELOCITY!) */}
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: "6px",
                    paddingBottom: "8px",
                    borderBottom: "1px solid rgba(148, 163, 184, 0.16)",
                  }}
                >
                  <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "#fbbf24" }}>
                    ⏰ ម៉ោងមាសប្រចាំប្រភេទឆានែល៖
                  </span>
                  <button
                    type="button"
                    className="pill-btn"
                    style={{ padding: "3px 10px", fontSize: "0.74rem" }}
                    onClick={() => {
                      setAutoConfig((prev) => ({
                        ...prev,
                        mode: "daily_slots",
                        dailyTimes: ["06:00", "19:00"],
                      }));
                      addToast("success", "🙏 បានជ្រើសម៉ោងមាសធម្មទេសនា (06:00 ព្រឹក & 19:00 ល្ងាច)!");
                    }}
                  >
                    🙏 ធម្មទេសនា (06:00, 19:00)
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    style={{ padding: "3px 10px", fontSize: "0.74rem" }}
                    onClick={() => {
                      setAutoConfig((prev) => ({
                        ...prev,
                        mode: "daily_slots",
                        dailyTimes: ["07:30", "12:00", "19:30"],
                      }));
                      addToast("success", "📰 បានជ្រើសម៉ោងមាសព័ត៌មាន/វិភាគ (07:30, 12:00, 19:30)!");
                    }}
                  >
                    📰 ព័ត៌មាន/វិភាគ (07:30, 12:00, 19:30)
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    style={{ padding: "3px 10px", fontSize: "0.74rem" }}
                    onClick={() => {
                      setAutoConfig((prev) => ({
                        ...prev,
                        mode: "daily_slots",
                        dailyTimes: ["08:00", "13:00", "19:00"],
                      }));
                      addToast("success", "⚡ បានជ្រើសម៉ោងមាស Shorts (08:00, 13:00, 19:00)!");
                    }}
                  >
                    ⚡ Shorts (08:00, 13:00, 19:00)
                  </button>
                </div>

                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "10px",
                    paddingTop: "8px",
                    borderTop: "1px solid rgba(148, 163, 184, 0.16)",
                    fontSize: "0.8rem",
                    color: "#cbd5e1",
                    cursor: "pointer",
                  }}
                >
                  <span>
                    🔀 រំកិលម៉ោងផុសស្វ័យប្រវត្តិកុំឱ្យជាន់ឆានែលផ្សេង (Smart Cross-Channel Stagger +43–73 នាទី)
                  </span>
                  <input
                    type="checkbox"
                    checked={staggerCrossChannelSchedule}
                    onChange={(e) => setStaggerCrossChannelSchedule(e.target.checked)}
                  />
                </label>
              </div>
            )}

            {/* PHASE 3: LATE-NIGHT PUBLIC WARNING + AUTO-BOOST STRIP */}
            {postMode === "public" && (new Date().getHours() >= 22 || new Date().getHours() < 5) && (
              <div
                style={{
                  padding: "8px 12px",
                  marginBottom: "10px",
                  borderRadius: "8px",
                  background: "rgba(245, 158, 11, 0.12)",
                  border: "1px solid rgba(245, 158, 11, 0.35)",
                  fontSize: "0.78rem",
                  color: "#fde68a",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "10px",
                  flexWrap: "wrap",
                }}
              >
                <span>
                  🌙 ពេលនេះយប់ជ្រៅហើយ (ម៉ោង {new Date().getHours()}:00) — បើផុស Public Now នឹងបាត់សន្ទុះ ២ ម៉ោងដំបូង! ណែនាំឱ្យប្រើ Smart Auto-Schedule ផុសម៉ោងមាស 06:00 ព្រឹក ឬ 19:00 ល្ងាចវិញ។
                </span>
                <button
                  type="button"
                  className="btn btn-sm studio-btn-amber"
                  onClick={() => {
                    setPostMode("schedule");
                    setAutoConfig((prev) => ({
                      ...prev,
                      mode: "daily_slots",
                      dailyTimes:
                        channelBoostStrategy.niche === "news"
                          ? ["07:30", "12:00", "19:30"]
                          : ["06:00", "19:00"],
                    }));
                  }}
                >
                  ⏰ ប្ដូរទៅ Smart Auto-Schedule
                </button>
              </div>
            )}

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "10px",
                padding: "10px 12px",
                marginBottom: "10px",
                borderRadius: "10px",
                background: "rgba(16, 185, 129, 0.08)",
                border: "1px solid rgba(16, 185, 129, 0.28)",
                fontSize: "0.78rem",
              }}
            >
              <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontWeight: 700, color: "#6ee7b7" }}>
                <input
                  type="checkbox"
                  checked={enableStage4AutoBoost}
                  onChange={(e) => setEnableStage4AutoBoost(e.target.checked)}
                />
                <span>
                  🚀 Algorithm Auto-Boost ពេលផុស៖{" "}
                  {channelBoostStrategy.defaultPlaylistName
                    ? `📂 Playlist "${channelBoostStrategy.defaultPlaylistName}"`
                    : "📂 Playlist (មិនទាន់ដាក់)"}{" "}
                  • {channelBoostStrategy.autoImportEndScreen ? "🔁 End Screen" : "End Screen បិទ"}{" "}
                  • {channelBoostStrategy.defaultPinnedComment ? "📌 Pinned Comment" : "📌 Comment (ទទេ)"}
                </span>
              </label>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                style={{ fontSize: "0.72rem", padding: "3px 9px" }}
                onClick={() => setActiveStage(5)}
              >
                ⚙️ កែក្នុងផ្ទាំងទី ៥
              </button>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
              <span style={{ fontSize: "0.84rem", color: "var(--muted)" }}>
                បានជ្រើសរើសសរុប៖{" "}
                <strong>{selectedLocalIds.length + checkedIds.length}</strong> វីដេអូ
              </span>

              <button
                type="button"
                className="btn btn-primary"
                onClick={handleApplyPostModeToSelection}
              >
                ⚡ អនុវត្តទម្រង់ផុស ({postMode.toUpperCase()}) លើវីដេអូដែលបានជ្រើសរើស
              </button>
            </div>
          </div>

          {/* SECTION A: LOCAL PIPELINE VIDEOS READY TO UPLOAD TO YOUTUBE */}
          {localQueue.length > 0 && (
            <div className="glass-panel" style={{ padding: "22px" }}>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  marginBottom: "14px",
                }}
              >
                  <div>
                    <h3 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#34d399" }}>
                      📤 វីដេអូត្រៀម Export & Post ឡើងឆានែល &quot;
                      {studioBrowser.channelName || activeChannel?.title || "YouTube Studio"}
                      &quot; ({localQueue.length})
                    </h3>
                    <p style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
                      Export (Mask + Track 2 + អក្សរ 1:1) ➔ ផុសស្ងាត់ៗ Background តាម Chrome Profile (គ្មាន Private Lock) ➔ លុប File បណ្ដោះអាសន្ន + បិទ Chrome សន្សំ RAM!
                    </p>
                  </div>

                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={handleExportSelectedLocalItemsToPC}
                      disabled={isSubmitting || isBurningOverlay || selectedLocalIds.length === 0}
                    >
                      {isBurningOverlay
                        ? singlePassProgress > 0
                          ? `⏳ Export PC (${singlePassProgress}%)...`
                          : "⏳ កំពុង Export..."
                        : `💾 Export ទុកក្នុង PC (${selectedLocalIds.length})`}
                    </button>

                    <button
                      type="button"
                      className="btn btn-success"
                      onClick={handleUploadLocalQueueToYouTube}
                      disabled={isSubmitting || isBurningOverlay || selectedLocalIds.length === 0}
                    >
                      {isSubmitting
                        ? singlePassProgress > 0
                          ? `⏳ Export & Post (${singlePassProgress}%)...`
                          : "⏳ កំពុងដំណើរការ (មើល Live Log)..."
                        : (studioBrowser.loggedIn || studioBrowser.channelId) &&
                          silentBackgroundChrome &&
                          !studioPauseBeforePublish
                        ? `🤫 Export & Post ស្ងាត់ៗ (${selectedLocalIds.length})`
                        : studioBrowser.loggedIn
                        ? `🤖 Export & Post តាម Chrome (${selectedLocalIds.length})`
                        : `🚀 Export & Post ទៅកាន់ YouTube (${selectedLocalIds.length})`}
                    </button>
                  </div>
                </div>

                {/* Chrome Real YouTube Studio Connection Status Banner */}
                {studioBrowser.loggedIn || Boolean(studioBrowser.channelId) ? (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      padding: "12px 14px",
                      marginBottom: "12px",
                      borderRadius: "10px",
                      background: "rgba(16, 185, 129, 0.12)",
                      border: "1px solid rgba(16, 185, 129, 0.45)",
                    }}
                  >
                    <div style={{ fontSize: "0.84rem", color: "#6ee7b7" }}>
                      {studioBrowser.browserRunning ? (
                        <>
                          <strong>✅ ភ្ជាប់ {studioBrowser.profileLabel} (Port {studioBrowser.cdpPort}) ជោគជ័យ៖</strong>{" "}
                          ឆានែល <strong>&quot;{studioBrowser.channelName}&quot;</strong> — បងអាចចុច <strong>💤 បិទ Chrome (សន្សំ RAM)</strong> បាន ហើយប្រើរបៀបផុសស្ងាត់ៗ!
                        </>
                      ) : (
                        <>
                          <strong>🤫 ត្រៀមផុសស្ងាត់ៗ ({studioBrowser.profileLabel} · 0 MB RAM)៖</strong>{" "}
                          ឆានែល <strong>&quot;{studioBrowser.channelName}&quot;</strong> — មិនបាច់បើក Chrome ឬ .bat ទេ ចុច <strong>Export & Post ស្ងាត់ៗ</strong> វានឹងបើក Background ផុសចប់ ហើយបិទវិញស្វ័យប្រវត្តិ!
                        </>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {studioBrowser.browserRunning && (
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={handleCloseStudioChrome}
                          disabled={studioBrowserLoading}
                        >
                          💤 បិទ Chrome (សន្សំ RAM)
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setShowChromeProfilesModal(true)}
                      >
                        🧩 ប្ដូរឆានែល / Brand ({studioBrowser.profiles.length})
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => handleOpenStudioChrome()}
                        disabled={studioBrowserLoading}
                      >
                        {studioBrowser.browserRunning ? "🌐 មើល Chrome" : "🔑 Login ឡើងវិញ"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => refreshStudioBrowserStatus(true, true)}
                      >
                        ↻ ពិនិត្យម្ដងទៀត
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      padding: "12px 14px",
                      marginBottom: "12px",
                      borderRadius: "10px",
                      background: "rgba(245, 158, 11, 0.12)",
                      border: "1px solid rgba(245, 158, 11, 0.42)",
                    }}
                  >
                    <div style={{ fontSize: "0.84rem", color: "#fde68a" }}>
                      {studioBrowser.browserRunning ? (
                        <>
                          <strong>⏳ {studioBrowser.profileLabel} កំពុងបើករង់ចាំ Login លើកដំបូង៖</strong>{" "}
                          សូម Login Gmail & YouTube Studio ក្នុងផ្ទាំង Chrome — ពេលចប់ App នឹងបិទ Chrome វិញស្វ័យប្រវត្តិ (0 MB RAM)! (បើមិនឃើញផ្ទាំង Chrome សូមបើក <code>Open-YouTube-Studio-Chrome.bat</code>)
                        </>
                      ) : (
                        <>
                          <strong>🔑 {studioBrowser.profileLabel} (Port {studioBrowser.cdpPort}) មិនទាន់ Login លើកដំបូងទេ៖</strong>{" "}
                          Login តែ <strong>១ ដងគត់</strong> ➔ ក្រោយចប់ App នឹងបិទ Chrome សល់ 0 MB RAM ហើយបងអាច <strong>Post BG ស្ងាត់ៗ</strong> ជារៀងរហូត!
                        </>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-success"
                        onClick={() =>
                          handleOpenStudioChrome(activeChromeProfileId, { trackAutoClose: true })
                        }
                        disabled={studioBrowserLoading}
                      >
                        {studioBrowserLoading
                          ? "⏳ កំពុងបើក Chrome..."
                          : studioBrowser.browserRunning
                          ? "🌐 បង្ហាញផ្ទាំង Chrome"
                          : "🔑 Login លើកដំបូង (ម្ដងគត់)"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setShowChromeProfilesModal(true)}
                      >
                        🧩 ឆានែល / Profiles ({studioBrowser.profiles.length || 1})
                      </button>
                      {studioBrowser.browserRunning && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => refreshStudioBrowserStatus(true, true)}
                        >
                          ↻ ពិនិត្យការភ្ជាប់
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setShowOAuthSetupModal(true)}
                      >
                        ⚙️ API Keys
                      </button>
                    </div>
                  </div>
                )}

                {/* Channel Trust Score & Anti-Spam Safety Guard Strip (IP Guard + Cooldown + Clean Metadata + Duplicate Alert) */}
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                    padding: "10px 14px",
                    marginBottom: "12px",
                    borderRadius: "10px",
                    background: "rgba(15, 23, 42, 0.65)",
                    border: "1px solid rgba(99, 102, 241, 0.28)",
                  }}
                >
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center", fontSize: "0.76rem" }}>
                      <span
                        style={{
                          padding: "3px 9px",
                          borderRadius: "999px",
                          fontWeight: 700,
                          background: studioBrowser.safetyGuards?.ipGuardWarning
                            ? "rgba(245, 158, 11, 0.18)"
                            : "rgba(16, 185, 129, 0.16)",
                          color: studioBrowser.safetyGuards?.ipGuardWarning ? "#fcd34d" : "#6ee7b7",
                          border: studioBrowser.safetyGuards?.ipGuardWarning
                            ? "1px solid rgba(245, 158, 11, 0.45)"
                            : "1px solid rgba(16, 185, 129, 0.4)",
                        }}
                      >
                        {studioBrowser.safetyGuards?.activeProxyServer
                          ? `🔒 Proxy ដាច់ដោយឡែក: ${studioBrowser.safetyGuards.activeProxyServer}`
                          : studioBrowser.safetyGuards?.ipGuardWarning
                          ? `⚠️ IP ជាន់គ្នា: ${studioBrowser.safetyGuards.currentPublicIp}`
                          : `🌐 IP ស្អាត: ${studioBrowser.safetyGuards?.currentPublicIp || "..."}`}
                      </span>

                      <span
                        style={{
                          padding: "3px 9px",
                          borderRadius: "999px",
                          fontWeight: 700,
                          background: studioBrowser.safetyGuards?.cooldownActive
                            ? "rgba(245, 158, 11, 0.18)"
                            : "rgba(16, 185, 129, 0.14)",
                          color: studioBrowser.safetyGuards?.cooldownActive ? "#fcd34d" : "#6ee7b7",
                          border: studioBrowser.safetyGuards?.cooldownActive
                            ? "1px solid rgba(245, 158, 11, 0.45)"
                            : "1px solid rgba(16, 185, 129, 0.35)",
                        }}
                      >
                        {studioBrowser.safetyGuards?.cooldownActive
                          ? `⏱️ Cooldown: រង់ចាំ ${Math.ceil(
                              studioBrowser.safetyGuards.cooldownRemainingSeconds / 60
                            )} នាទី`
                          : "✅ Cooldown ស្អាត"}
                      </span>

                      <span
                        style={{
                          padding: "3px 9px",
                          borderRadius: "999px",
                          fontWeight: 700,
                          background: "rgba(99, 102, 241, 0.16)",
                          color: "#c7d2fe",
                          border: "1px solid rgba(99, 102, 241, 0.38)",
                        }}
                      >
                        ✨ Clean Metadata (-map_metadata -1)
                      </span>

                      {clipperOnline && (
                        <span
                          style={{
                            padding: "3px 9px",
                            borderRadius: "999px",
                            fontWeight: 700,
                            background: clipperStretchBugDetected
                              ? "rgba(245, 158, 11, 0.2)"
                              : "rgba(16, 185, 129, 0.14)",
                            color: clipperStretchBugDetected ? "#fcd34d" : "#6ee7b7",
                            border: clipperStretchBugDetected
                              ? "1px solid rgba(245, 158, 11, 0.5)"
                              : "1px solid rgba(16, 185, 129, 0.35)",
                          }}
                        >
                          {clipperStretchBugDetected
                            ? "⚠️ Clipper Server ត្រូវជួសជុលទ្រាយ 9:16"
                            : "📐 សមាមាត្រ 16:9 / 9:16 ស្អាត"}
                        </span>
                      )}

                      {selectedLocalIds.some((id) => Boolean(duplicateGuardByLocalId[id])) && (
                        <span
                          style={{
                            padding: "3px 9px",
                            borderRadius: "999px",
                            fontWeight: 700,
                            background: "rgba(239, 68, 68, 0.2)",
                            color: "#fca5a5",
                            border: "1px solid rgba(239, 68, 68, 0.45)",
                          }}
                        >
                          🚨 មានវីដេអូធ្លាប់ផុសរួច!
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      disabled={checkingPublicIp}
                      onClick={handleCheckPublicIp}
                    >
                      {checkingPublicIp ? "⏳ ពិនិត្យ IP..." : "↻ ពិនិត្យ IP ថ្មី"}
                    </button>
                  </div>

                  {clipperStretchBugDetected && (
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "8px",
                        padding: "8px 10px",
                        borderRadius: "8px",
                        background: "rgba(245, 158, 11, 0.14)",
                        border: "1px solid rgba(245, 158, 11, 0.42)",
                        fontSize: "0.78rem",
                        color: "#fde68a",
                      }}
                    >
                      <span>
                        ⚠️ <strong>ការពារវីដេអូទ្រាយ៖</strong> Clipper Pro លើ PC Server ({clipperRemoteHost || "localhost"}:5000) នៅមានកំហុស <code>studioVideoPlayer</code> ដែលធ្វើឱ្យវីដេអូឈរ 9:16 ទ្រាយផ្ដេកពេល Export! សូមចុច <code>Fix-Clipper-Stretch.bat</code> លើ PC Server តែ ១ ដង រួចចុច «ពិនិត្យស្ថានភាព»។
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        style={{ padding: "2px 8px", fontSize: "0.72rem" }}
                        disabled={checkingClipperStretch}
                        onClick={handleRecheckClipperStretchStatus}
                      >
                        {checkingClipperStretch ? "⏳..." : "↻ ពិនិត្យស្ថានភាព"}
                      </button>
                    </div>
                  )}

                  {studioBrowser.safetyGuards?.ipGuardWarning && (
                    <div style={{ fontSize: "0.78rem", color: "#fcd34d" }}>
                      {studioBrowser.safetyGuards.ipGuardWarning}
                    </div>
                  )}

                  {studioBrowser.safetyGuards?.cooldownWarning && (
                    <div style={{ fontSize: "0.78rem", color: "#fde68a" }}>
                      {studioBrowser.safetyGuards.cooldownWarning}
                    </div>
                  )}
                </div>

                {/* Zero-Footprint PC Disk Protection + Human Review Safety Toggle + Batch Pacing Delay */}
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                    padding: "10px 14px",
                    marginBottom: "14px",
                    borderRadius: "10px",
                    background: "rgba(15, 23, 42, 0.55)",
                    border: "1px solid rgba(52, 211, 153, 0.25)",
                  }}
                >
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      fontSize: "0.84rem",
                      fontWeight: 700,
                      color: "#6ee7b7",
                      cursor: "pointer",
                      paddingBottom: "6px",
                      borderBottom: "1px solid rgba(52, 211, 153, 0.22)",
                    }}
                  >
                    <span>
                      🤫 ផុសស្ងាត់ៗនៅ Background & បិទ Chrome ស្វ័យប្រវត្តិក្រោយចប់ (សន្សំ RAM 0 MB · មិនបាច់បើក .bat រហូត!)
                    </span>
                    <input
                      type="checkbox"
                      checked={silentBackgroundChrome}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSilentBackgroundChrome(checked);
                        if (checked) setStudioPauseBeforePublish(false);
                      }}
                    />
                  </label>

                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      fontSize: "0.84rem",
                      fontWeight: 600,
                      color: "#e2e8f0",
                      cursor: "pointer",
                    }}
                  >
                    <span>
                      🧹 លុបឯកសារ Export បណ្ដោះអាសន្នស្វ័យប្រវត្តិក្រោយ Post ចូល YouTube ជោគជ័យ (កុំឱ្យពេញ Drive PC)
                    </span>
                    <input
                      type="checkbox"
                      checked={autoDeleteTempAfterUpload}
                      onChange={(e) => setAutoDeleteTempAfterUpload(e.target.checked)}
                    />
                  </label>

                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      fontSize: "0.82rem",
                      fontWeight: 600,
                      color: "#cbd5e1",
                      cursor: "pointer",
                      paddingTop: "6px",
                      borderTop: "1px solid rgba(148, 163, 184, 0.16)",
                    }}
                  >
                    <span>
                      ✋ ឈប់នៅផ្ទាំងចុងក្រោយក្នុង Chrome មុនចុចផុស (បើធីក នឹងបង្ហាញផ្ទាំង Chrome ដើម្បីបងពិនិត្យដោយដៃ)
                    </span>
                    <input
                      type="checkbox"
                      checked={studioPauseBeforePublish}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setStudioPauseBeforePublish(checked);
                        if (checked) setSilentBackgroundChrome(false);
                      }}
                    />
                  </label>

                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "10px",
                      fontSize: "0.82rem",
                      fontWeight: 600,
                      color: "#cbd5e1",
                      paddingTop: "6px",
                      borderTop: "1px solid rgba(148, 163, 184, 0.16)",
                    }}
                  >
                    <span>
                      ⏱️ គម្លាតរង់ចាំធម្មជាតិរវាងវីដេអូនីមួយៗ (ពេលផុសច្រើនវីដេអូក្នុង Batch តែមួយ)
                    </span>
                    <select
                      className="select-field"
                      style={{ width: "auto", padding: "4px 10px", fontSize: "0.8rem" }}
                      value={chromeBatchDelayPreset}
                      onChange={(e) =>
                        setChromeBatchDelayPreset(e.target.value as BatchDelayPreset)
                      }
                    >
                      <option value="fast">⚡ លឿនល្មម (15–35 វិនាទី)</option>
                      <option value="natural">🌿 ធម្មជាតិដូចមនុស្ស (45–90 វិនាទី · ណែនាំ)</option>
                      <option value="extra_safe">🛡️ សុវត្ថិភាពខ្ពស់ (2–3 នាទី)</option>
                    </select>
                  </div>

                  {stage4LastError && (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "8px",
                        background: "rgba(239, 68, 68, 0.16)",
                        border: "1px solid rgba(239, 68, 68, 0.5)",
                        color: "#fecaca",
                        fontSize: "0.8rem",
                      }}
                    >
                      <span>❌ <strong>កំហុសពិតប្រាកដ៖</strong> {stage4LastError}</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        style={{ padding: "2px 8px", fontSize: "0.72rem" }}
                        onClick={() => setStage4LastError("")}
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  {stage4ExportStatus && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      <div style={{ fontSize: "0.8rem", color: "#fbbf24", fontWeight: 700 }}>
                        {stage4ExportStatus}
                      </div>
                      {singlePassProgress > 0 && (
                        <div
                          style={{
                            width: "100%",
                            height: "8px",
                            borderRadius: "999px",
                            background: "rgba(148, 163, 184, 0.2)",
                            overflow: "hidden",
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.min(100, singlePassProgress)}%`,
                              height: "100%",
                              background: "linear-gradient(90deg, #10b981, #fbbf24)",
                              transition: "width 0.25s ease",
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Full-Pipeline Real-Time Live Log Console (Export -> Silent Chrome -> Upload % -> Title -> Save -> Delete -> FINISH / Real Error!) */}
                  {stage4LiveLogs.length > 0 && (
                    <div
                      style={{
                        marginTop: "4px",
                        borderRadius: "10px",
                        background: "#050811",
                        border: "1px solid rgba(99, 102, 241, 0.35)",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                          padding: "7px 12px",
                          background: "rgba(15, 23, 42, 0.9)",
                          borderBottom: "1px solid rgba(148, 163, 184, 0.16)",
                          fontSize: "0.76rem",
                          fontWeight: 700,
                          color: "#93c5fd",
                        }}
                      >
                        <span>
                          📟 Live Pipeline Log ({stage4LiveLogs.length} ជំហាន — Export ➔ Upload ➔ Save ➔ Cleanup ➔ Finish)
                        </span>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            style={{ padding: "2px 8px", fontSize: "0.7rem" }}
                            onClick={() => {
                              const txt = stage4LiveLogs
                                .map((l) => `[${l.time}] [${l.step}] ${l.message}`)
                                .join("\n");
                              navigator.clipboard
                                ?.writeText(txt)
                                .then(() => addToast("success", "បានចម្លង Live Log រួចរាល់!"))
                                .catch(() => {});
                            }}
                          >
                            📋 ចម្លង Log
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            style={{ padding: "2px 8px", fontSize: "0.7rem" }}
                            onClick={() => setStage4LiveLogs([])}
                          >
                            🧹 សម្អាត
                          </button>
                        </div>
                      </div>
                      <div
                        ref={stage4LogContainerRef}
                        style={{
                          maxHeight: "260px",
                          overflowY: "auto",
                          padding: "10px 12px",
                          display: "flex",
                          flexDirection: "column",
                          gap: "5px",
                          fontSize: "0.76rem",
                          lineHeight: 1.45,
                        }}
                      >
                        {stage4LiveLogs.map((log) => {
                          const colorMap: Record<Stage4LiveLogEntry["level"], string> = {
                            info: "#cbd5e1",
                            step: "#7dd3fc",
                            success: "#6ee7b7",
                            warn: "#fcd34d",
                            error: "#fca5a5",
                          };
                          return (
                            <div
                              key={log.id}
                              style={{
                                display: "flex",
                                gap: "8px",
                                alignItems: "flex-start",
                                color: colorMap[log.level],
                                padding: log.level === "error" ? "4px 6px" : "1px 0",
                                borderRadius: "6px",
                                background:
                                  log.level === "error"
                                    ? "rgba(239, 68, 68, 0.14)"
                                    : log.step === "FINISH" && log.level === "success"
                                    ? "rgba(16, 185, 129, 0.14)"
                                    : "transparent",
                                fontWeight:
                                  log.level === "error" || log.step === "FINISH" ? 700 : 500,
                              }}
                            >
                              <span style={{ color: "#64748b", flexShrink: 0, fontFamily: "monospace" }}>
                                [{log.time}]
                              </span>
                              <span
                                style={{
                                  flexShrink: 0,
                                  padding: "0 5px",
                                  borderRadius: "4px",
                                  fontSize: "0.68rem",
                                  fontWeight: 700,
                                  background: "rgba(148, 163, 184, 0.14)",
                                  color: colorMap[log.level],
                                  fontFamily: "monospace",
                                }}
                              >
                                {log.step}
                              </span>
                              <span style={{ wordBreak: "break-word" }}>{log.message}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid-layout">
                  {localQueue.map((item) => {
                    const isSel = selectedLocalIds.includes(item.id);
                    const hasPendingExport = Boolean(
                      item.pendingStage2Mask ||
                        item.pendingTextOverlay?.enabled ||
                        clipperLiveFrames[item.id]?.hasEdits
                    );
                    const cardPreviewImg =
                      (item.useCustomThumbnail ? item.thumbnailUrl : "") ||
                      item.previewCompositeUrl ||
                      item.thumbnailUrl ||
                      "";
                    return (
                      <div
                        key={item.id}
                        className={`glass-card ${isSel ? "selected" : ""}`}
                        style={{ display: "flex", flexDirection: "column", gap: "10px" }}
                      >
                        <div style={{ position: "relative" }}>
                          {cardPreviewImg ? (
                            <Image
                              src={cardPreviewImg}
                              alt={item.title}
                              width={320}
                              height={180}
                              unoptimized
                              style={{
                                width: "100%",
                                height: "auto",
                                borderRadius: "8px",
                                aspectRatio: "16/9",
                                objectFit: "cover",
                                display: "block",
                              }}
                            />
                          ) : (
                            <div style={{ position: "relative" }}>
                              <video
                                src={item.streamUrl}
                                controls={Boolean(stage4PlayingIds[item.id])}
                                preload="metadata"
                                playsInline
                                onPause={() =>
                                  setStage4PlayingIds((prev) =>
                                    prev[item.id] ? { ...prev, [item.id]: false } : prev
                                  )
                                }
                                onEnded={() =>
                                  setStage4PlayingIds((prev) =>
                                    prev[item.id] ? { ...prev, [item.id]: false } : prev
                                  )
                                }
                                style={{
                                  width: "100%",
                                  borderRadius: "8px",
                                  aspectRatio: "16/9",
                                  background: "#000",
                                  display: "block",
                                  objectFit: "contain",
                                }}
                              />
                              {!stage4PlayingIds[item.id] && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    const vid =
                                      e.currentTarget.parentElement?.querySelector("video");
                                    setStage4PlayingIds((prev) => ({
                                      ...prev,
                                      [item.id]: true,
                                    }));
                                    if (vid) {
                                      vid.play().catch(() => {});
                                    }
                                  }}
                                  style={{
                                    position: "absolute",
                                    top: "8px",
                                    left: "8px",
                                    padding: "3px 9px",
                                    borderRadius: "999px",
                                    border: "1px solid rgba(255,255,255,0.28)",
                                    background: "rgba(9, 13, 22, 0.78)",
                                    color: "#f8fafc",
                                    fontSize: "0.7rem",
                                    fontWeight: 700,
                                    cursor: "pointer",
                                  }}
                                >
                                  ▶ ចាក់មើល
                                </button>
                              )}
                            </div>
                          )}

                          <span
                            style={{
                              position: "absolute",
                              top: "8px",
                              right: "8px",
                              padding: "2px 8px",
                              borderRadius: "6px",
                              fontSize: "0.7rem",
                              fontWeight: 700,
                              background: hasPendingExport
                                ? "rgba(245, 158, 11, 0.92)"
                                : "rgba(16, 185, 129, 0.9)",
                              color: "#090d16",
                            }}
                          >
                            {hasPendingExport
                              ? "✨ ត្រៀម Export Mask+អក្សរពេល Post"
                              : "✓ រួចរាល់"}
                          </span>
                        </div>

                        <div style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
                          {item.useCustomThumbnail
                            ? "🖼️ ប្រើ Thumbnail ដាច់ដោយឡែកលើ YouTube"
                            : "🎬 ប្រើសាច់វីដេអូផ្ទាល់ជា Thumbnail លើ YouTube"}
                        </div>

                        {duplicateGuardByLocalId[item.id] && (
                          <div
                            style={{
                              padding: "6px 8px",
                              borderRadius: "8px",
                              fontSize: "0.73rem",
                              fontWeight: 700,
                              background: "rgba(239, 68, 68, 0.16)",
                              border: "1px solid rgba(239, 68, 68, 0.45)",
                              color: "#fca5a5",
                            }}
                          >
                            🚨 ធ្លាប់ផុស ({duplicateGuardByLocalId[item.id].matchReason === "title" ? "ចំណងជើងដូចគ្នា" : "ឯកសារដូចគ្នា"}) លើ &quot;
                            {duplicateGuardByLocalId[item.id].matchedProfileName}&quot; រួចហើយ — គួរកែ Mask/អក្សរ/ចំណងជើងសិន!
                          </div>
                        )}

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "6px",
                            fontSize: "0.82rem",
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={isSel}
                            onChange={() =>
                              setSelectedLocalIds((prev) =>
                                prev.includes(item.id)
                                  ? prev.filter((i) => i !== item.id)
                                  : [...prev, item.id]
                              )
                            }
                          />
                          ជ្រើសរើសបង្ហោះ
                        </label>

                        <span className="badge badge-scheduled">
                          {item.publishAt
                            ? "🕒 Scheduled"
                            : item.privacyStatus === "public"
                              ? "🌐 Public"
                              : item.privacyStatus === "unlisted"
                                ? "🔗 Unlisted"
                                : "🔒 Draft"}
                        </span>
                      </div>

                      <input
                        type="text"
                        className="input-field"
                        value={item.title}
                        onChange={(e) =>
                          mutateLocalQueueItem(item.id, {
                            title: e.target.value.slice(0, 100),
                          })
                        }
                      />

                      <input
                        type="datetime-local"
                        className="input-field"
                        value={item.publishAt ? isoToLocalDatetime(item.publishAt) : ""}
                        onChange={(e) => {
                          const iso = localDatetimeToIso(e.target.value);
                          mutateLocalQueueItem(item.id, {
                            publishAt: iso || undefined,
                            privacyStatus: "private",
                          });
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* SECTION B: EXISTING VIDEOS ON SELECTED YOUTUBE CHANNEL */}
          <div className="glass-panel" style={{ padding: "18px 22px" }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
                marginBottom: "14px",
              }}
            >
              <div className="pill-bar">
                {(
                  [
                    ["all", `ទាំងអស់ (${effectiveVideos.length})`],
                    ["unscheduled", `Drafts (${stats.unscheduled})`],
                    ["scheduled", `បានកំណត់ម៉ោង (${stats.scheduled})`],
                    ["modified", `បានកែប្រែ (${stats.modified})`],
                    ["shorts", `Shorts ≤60s`],
                    ["unlisted", `Unlisted`],
                    ["public", `Public`],
                  ] as Array<[FilterTab, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    className={`pill-btn ${filterTab === key ? "active" : ""}`}
                    onClick={() => setFilterTab(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="pill-bar">
                <button
                  className={`pill-btn ${viewMode === "grid" ? "active" : ""}`}
                  onClick={() => setViewMode("grid")}
                >
                  ⊞ Grid
                </button>
                <button
                  className={`pill-btn ${viewMode === "table" ? "active" : ""}`}
                  onClick={() => setViewMode("table")}
                >
                  ☰ Table
                </button>
                <button
                  className={`pill-btn ${viewMode === "calendar" ? "active" : ""}`}
                  onClick={() => setViewMode("calendar")}
                >
                  📅 Calendar
                </button>
              </div>
            </div>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
                marginBottom: "16px",
              }}
            >
              <input
                type="search"
                className="input-field"
                style={{ maxWidth: "400px" }}
                placeholder="ស្វែងរកតាមចំណងជើង ពិពណ៌នា ឬ Tag..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => setCheckedIds(filteredVideos.map((v) => v.id))}
                >
                  ជ្រើសទាំងអស់
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => setCheckedIds([])}
                >
                  ដកការជ្រើសរើស
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={handleDownloadCsv}
                >
                  ⬇️ Export CSV
                </button>
              </div>
            </div>

            {loadingVideos ? (
              <div style={{ textAlign: "center", padding: "2rem" }}>
                កំពុងទាញយកវីដេអូពីឆានែល YouTube...
              </div>
            ) : viewMode === "grid" ? (
              <div className="grid-layout">
                {filteredVideos.map((video) => {
                  const isChecked = checkedIds.includes(video.id);
                  const conflict = conflicts[video.id];
                  return (
                    <div
                      key={video.id}
                      className={`glass-card ${isChecked ? "selected" : ""} ${video.isModified ? "modified" : ""
                        } ${conflict ? "conflict" : ""}`}
                      style={{ display: "flex", flexDirection: "column", gap: "10px" }}
                    >
                      <div style={{ position: "relative" }}>
                        {video.thumbnailUrl && (
                          <Image
                            src={video.thumbnailUrl}
                            alt={video.title}
                            width={320}
                            height={180}
                            unoptimized
                            style={{
                              width: "100%",
                              height: "auto",
                              borderRadius: "8px",
                              aspectRatio: "16/9",
                              objectFit: "cover",
                            }}
                          />
                        )}
                        <label
                          style={{
                            position: "absolute",
                            top: "8px",
                            left: "8px",
                            background: "rgba(0,0,0,0.75)",
                            padding: "4px 8px",
                            borderRadius: "6px",
                            display: "flex",
                            alignItems: "center",
                            gap: "6px",
                            fontSize: "0.76rem",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() =>
                              setCheckedIds((prev) =>
                                prev.includes(video.id)
                                  ? prev.filter((id) => id !== video.id)
                                  : [...prev, video.id]
                              )
                            }
                          />
                          Select
                        </label>
                        <span
                          style={{
                            position: "absolute",
                            bottom: "8px",
                            right: "8px",
                            background: "rgba(0,0,0,0.8)",
                            padding: "2px 7px",
                            borderRadius: "5px",
                            fontSize: "0.74rem",
                            fontWeight: 700,
                          }}
                        >
                          {video.durationFormatted}
                        </span>
                      </div>

                      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                        {video.publishAt ? (
                          <span className="badge badge-scheduled">🕒 Scheduled</span>
                        ) : video.privacyStatus === "private" ? (
                          <span className="badge badge-draft">🔒 Private Draft</span>
                        ) : video.privacyStatus === "unlisted" ? (
                          <span className="badge badge-unlisted">🔗 Unlisted</span>
                        ) : (
                          <span className="badge badge-public">🌐 Public</span>
                        )}
                        {video.isShort && <span className="badge badge-short">⚡ Short</span>}
                        {video.isModified && (
                          <span className="badge badge-modified">● Unsaved</span>
                        )}
                      </div>

                      <h4 style={{ fontSize: "0.95rem", fontWeight: 700 }}>
                        {video.title}
                      </h4>

                      <div style={{ marginTop: "auto" }}>
                        <input
                          type="datetime-local"
                          className="input-field"
                          value={
                            video.publishAt ? isoToLocalDatetime(video.publishAt) : ""
                          }
                          onChange={(e) => handleDateChange(video.id, e.target.value)}
                        />
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            marginTop: "8px",
                          }}
                        >
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => setEditingVideoId(video.id)}
                          >
                            ✏️ កែលម្អិត
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => {
                              setStage3SourceTab("channel");
                              setThumbTargetId(video.id);
                              setThumbConfig((p) => ({
                                ...p,
                                headline: video.title.slice(0, 65),
                              }));
                              setActiveStage(3);
                            }}
                          >
                            🎨 កែ Thumbnail
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : viewMode === "table" ? (
              <div className="table-wrapper">
                <table className="video-table">
                  <thead>
                    <tr>
                      <th>Select</th>
                      <th>Title</th>
                      <th>Status</th>
                      <th>Schedule Time</th>
                      <th>Privacy</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredVideos.map((video) => (
                      <tr key={video.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={checkedIds.includes(video.id)}
                            onChange={() =>
                              setCheckedIds((prev) =>
                                prev.includes(video.id)
                                  ? prev.filter((id) => id !== video.id)
                                  : [...prev, video.id]
                              )
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            className="input-field"
                            value={video.title}
                            onChange={(e) =>
                              mutateVideoChange(video.id, {
                                title: e.target.value.slice(0, 100),
                              })
                            }
                          />
                        </td>
                        <td>
                          {video.publishAt ? (
                            <span className="badge badge-scheduled">Scheduled</span>
                          ) : (
                            <span className="badge badge-draft">
                              {video.privacyStatus}
                            </span>
                          )}
                        </td>
                        <td>
                          <input
                            type="datetime-local"
                            className="input-field"
                            value={
                              video.publishAt
                                ? isoToLocalDatetime(video.publishAt)
                                : ""
                            }
                            onChange={(e) =>
                              handleDateChange(video.id, e.target.value)
                            }
                          />
                        </td>
                        <td>
                          <select
                            className="select-field"
                            value={video.privacyStatus}
                            onChange={(e) =>
                              mutateVideoChange(video.id, {
                                publishAt: null,
                                privacyStatus: e.target.value as PrivacyStatus,
                              })
                            }
                          >
                            <option value="private">Private Draft</option>
                            <option value="unlisted">Unlisted</option>
                            <option value="public">Public</option>
                          </select>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => setEditingVideoId(video.id)}
                          >
                            ✏️
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                {calendarDays.map(([dayKey, dayVideos]) => (
                  <div key={dayKey} className="glass-card">
                    <h4 style={{ marginBottom: "10px", fontWeight: 700 }}>
                      📅 {dayKey} ({dayVideos.length} វីដេអូ)
                    </h4>
                    {dayVideos.map((v) => (
                      <div
                        key={v.id}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "8px 0",
                          borderTop: "1px solid var(--border)",
                        }}
                      >
                        <div>
                          <strong style={{ color: "#7dd3fc", marginRight: "10px" }}>
                            {isoToLocalDatetime(v.publishAt).slice(11, 16)}
                          </strong>
                          <span>{v.title}</span>
                        </div>
                        <input
                          type="datetime-local"
                          className="input-field"
                          style={{ width: "auto" }}
                          value={v.publishAt ? isoToLocalDatetime(v.publishAt) : ""}
                          onChange={(e) => handleDateChange(v.id, e.target.value)}
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}

            {/* CSV Import Quick Box */}
            <div
              style={{
                marginTop: "18px",
                paddingTop: "14px",
                borderTop: "1px solid var(--border)",
                display: "flex",
                flexWrap: "wrap",
                gap: "10px",
                alignItems: "center",
              }}
            >
              <input
                type="text"
                className="input-field"
                style={{ flex: 1, minWidth: "260px" }}
                placeholder="នាំចូលកាលវិភាគពី CSV (ឧ. yt_draft_01,2026-12-01T09:00:00Z,Title)"
                value={csvImportText}
                onChange={(e) => setCsvImportText(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={handleImportCsv}
              >
                ⬆️ Import CSV
              </button>
              {nextPageToken && !isDemoMode && (
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={async () => {
                    if (!activeChannel?.uploadsPlaylistId || !nextPageToken) return;
                    setLoadingMore(true);
                    try {
                      const r = await fetch(
                        `/api/youtube/videos?channelId=${encodeURIComponent(
                          selectedChannelId
                        )}&playlistId=${encodeURIComponent(
                          activeChannel.uploadsPlaylistId
                        )}&pageToken=${encodeURIComponent(nextPageToken)}`
                      );
                      const d = await r.json();
                      if (r.ok && d.videos) {
                        setVideos((prev) => [...prev, ...d.videos]);
                        setNextPageToken(d.nextPageToken || null);
                      }
                    } finally {
                      setLoadingMore(false);
                    }
                  }}
                  disabled={loadingMore}
                >
                  {loadingMore ? "កំពុងទាញ..." : "⬇️ ទាញវីដេអូបន្ថែម"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {editingVideo && (
        <div className="modal-backdrop" onClick={() => setEditingVideoId(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginBottom: "12px", fontWeight: 800 }}>
              កែសម្រួលវីដេអូលម្អិត
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <input
                type="text"
                className="input-field"
                value={editingVideo.title}
                onChange={(e) =>
                  mutateVideoChange(editingVideo.id, {
                    title: e.target.value.slice(0, 100),
                  })
                }
              />
              <textarea
                rows={4}
                className="textarea-field"
                value={editingVideo.description}
                onChange={(e) =>
                  mutateVideoChange(editingVideo.id, {
                    description: e.target.value,
                  })
                }
              />
              <input
                type="text"
                className="input-field"
                placeholder="Tags (comma-separated)"
                value={editingVideo.tags.join(", ")}
                onChange={(e) =>
                  mutateVideoChange(editingVideo.id, {
                    tags: e.target.value
                      .split(",")
                      .map((t) => t.trim())
                      .filter(Boolean),
                  })
                }
              />
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setEditingVideoId(null)}
                >
                  រួចរាល់
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Floating Unsaved Changes Action Bar */}
      {modifiedVideos.length > 0 && (
        <div
          className="glass-panel animate-fade-in"
          style={{
            position: "fixed",
            bottom: "20px",
            left: "50%",
            transform: "translateX(-50%)",
            padding: "14px 24px",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "16px",
            zIndex: 150,
            background: "rgba(16, 20, 30, 0.96)",
            border: "1px solid rgba(16, 185, 129, 0.6)",
          }}
        >
          <span style={{ fontWeight: 700, color: "#34d399" }}>
            ● មានវីដេអូ {modifiedVideos.length} បានកែប្រែ (ឆានែល៖{" "}
            {activeChannel?.title})
          </span>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => setChanges({})}
            disabled={isSubmitting}
          >
            បោះបង់
          </button>
          <button
            type="button"
            className="btn btn-success"
            onClick={handleSaveYouTubeChanges}
            disabled={isSubmitting}
          >
            {isSubmitting
              ? "កំពុងរក្សាទុក..."
              : `🚀 រក្សាទុកទៅកាន់ YouTube (${modifiedVideos.length})`}
          </button>
        </div>
      )}
      </div>
      {oauthSetupModal}
      {chromeProfilesModal}
    </>
  );
}

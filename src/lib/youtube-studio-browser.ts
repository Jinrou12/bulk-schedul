import fs from "fs";
import path from "path";
import { execFile, spawn } from "child_process";
import type { Browser, Page } from "playwright-core";
import {
  ensureChromeProxyArgForProfile,
  importProxiesToPool,
  maskProxyForDisplay,
  pickFirstUnassignedProxyFromPool,
  readProxyPool,
  removeProxyFromPool,
  sanitizeProxyServer,
  sanitizeRotateUrl,
  testProxyServer,
  triggerProxyRotateUrl,
  type ProxyHealthResult,
  type StudioProxyPoolEntry,
  type StudioProxyPoolItemWithAssignment,
} from "./studio-proxy-manager";
import { downloadRemoteMediaToTempFile } from "@/lib/remote-clipper-bridge";
import type { PrivateStudioAnalyticsSnapshot } from "@/lib/youtube-growth-engine";

export {
  importProxiesToPool,
  maskProxyForDisplay,
  removeProxyFromPool,
  sanitizeProxyServer,
  sanitizeRotateUrl,
  testProxyServer,
  triggerProxyRotateUrl,
  type ProxyHealthResult,
  type StudioProxyPoolEntry,
  type StudioProxyPoolItemWithAssignment,
};

export const STUDIO_CDP_BASE_PORT = 9225;
export const DEFAULT_STUDIO_PROFILE_DIR = path.join(process.cwd(), "chrome_studio_profile");
export const STUDIO_PROFILES_ROOT = path.join(process.cwd(), "chrome_profiles");
const PROFILES_REGISTRY_PATH = path.join(process.cwd(), ".chrome-profiles.json");

const DOWNLOADS_DIR = path.join(process.cwd(), "downloads");
const CLIPPER_PROJECT_DIR = path.resolve(process.cwd(), "..", "Vdo to clip multi");
const CLIPPER_OUTPUT_DIR = path.join(CLIPPER_PROJECT_DIR, "output_clips");
const THUMBNAILS_DIR = path.join(process.cwd(), "thumbnails");

const CROSS_CHANNEL_COOLDOWN_MINUTES = 10;
const IP_CONFLICT_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface StudioUploadHistoryEntry {
  title: string;
  normalizedTitle: string;
  filename: string;
  baseKey: string;
  uploadedAt: string;
  youtubeVideoId: string | null;
}

export interface StudioBrandChannelRecord {
  channelId: string;
  channelName: string;
  channelAvatarUrl: string | null;
  lastSeenAt: string;
}

export interface StudioChromeProfileRecord {
  id: string;
  label: string;
  port: number;
  profileDir: string;
  proxyServer: string | null;
  proxyRotateUrl: string | null;
  channelId: string | null;
  channelName: string | null;
  channelAvatarUrl: string | null;
  brandChannels: StudioBrandChannelRecord[];
  lastUploadIp: string | null;
  lastUploadedAt: string | null;
  recentScheduledTimes: string[];
  uploadHistory: StudioUploadHistoryEntry[];
  createdAt: string;
}

export interface StudioChromeProfileWithLive extends StudioChromeProfileRecord {
  browserRunning: boolean;
  proxyDisplayServer: string | null;
}

export interface StudioSafetyGuards {
  currentPublicIp: string | null;
  activeProxyServer: string | null;
  ipConflictProfileLabel: string | null;
  ipGuardWarning: string | null;
  cooldownActive: boolean;
  cooldownRemainingSeconds: number;
  cooldownOtherProfileLabel: string | null;
  cooldownWarning: string | null;
  otherScheduledTimes: string[];
}

export interface StudioBrowserStatus {
  profileId: string;
  profileLabel: string;
  cdpPort: number;
  browserRunning: boolean;
  loggedIn: boolean;
  needsLogin: boolean;
  readyForSilentPost: boolean;
  channelId: string | null;
  channelName: string | null;
  channelAvatarUrl: string | null;
  currentUrl: string | null;
  browserExecutable: string | null;
  profileDir: string;
  message: string;
  profiles: StudioChromeProfileWithLive[];
  proxyPool: StudioProxyPoolItemWithAssignment[];
  safetyGuards: StudioSafetyGuards;
}

export interface StudioBrowserUploadItem {
  id: string;
  filename: string;
  source: "downloads" | "clipper" | "clipper_root";
  title: string;
  description: string;
  tags: string[];
  privacyStatus: "private" | "unlisted" | "public";
  publishAt?: string | null;
  madeForKids?: boolean;
  uploadCustomThumbnail?: boolean;
  deleteFileAfterUpload?: boolean;
  thumbnailDataUrl?: string | null;
  playlistName?: string | null;
  autoImportEndScreen?: boolean;
  pinnedCommentText?: string | null;
}

export interface StudioBrowserUploadResult {
  localId: string;
  title: string;
  youtubeVideoId: string | null;
  youtubeUrl: string | null;
  status: "published" | "scheduled" | "draft" | "unlisted" | "ready_for_review";
  publishAt?: string | null;
  thumbnailSet: boolean;
  deletedTempFile: boolean;
  note?: string;
}

export type StudioLogLevel = "info" | "step" | "success" | "warn" | "error";

export interface StudioLogEvent {
  time: string;
  level: StudioLogLevel;
  step: string;
  message: string;
}

function formatNowTime(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

let cachedPublicIp: { ip: string | null; fetchedAt: number } = {
  ip: null,
  fetchedAt: 0,
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function humanPause(minMs = 450, maxMs = 950): Promise<void> {
  const span = Math.max(0, maxMs - minMs);
  const delay = minMs + Math.floor(Math.random() * (span + 1));
  return sleep(delay);
}

export function normalizeTitleKey(title: string): string {
  return (title || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeFilenameBaseKey(filename: string): string {
  const base = path
    .basename(filename || "")
    .replace(/\.(mp4|mov|mkv|webm)$/i, "")
    .replace(/^(dl_|clipper_|final_|dharma_16x9_|Clip_)/i, "")
    .replace(/_\d{9,}$/i, "")
    .toLowerCase()
    .trim();
  return base || (filename || "").toLowerCase().trim();
}

export async function detectCurrentPublicIp(forceRefresh = false): Promise<string | null> {
  const now = Date.now();
  if (!forceRefresh && now - cachedPublicIp.fetchedAt < 25000 && cachedPublicIp.ip) {
    return cachedPublicIp.ip;
  }

  const endpoints = [
    { url: "https://api.ipify.org?format=json", isJson: true },
    { url: "https://api4.ipify.org?format=json", isJson: true },
    { url: "https://ifconfig.me/ip", isJson: false },
  ];

  for (const ep of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(ep.url, {
        cache: "no-store",
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;

      let ip = "";
      if (ep.isJson) {
        const j = (await res.json()) as { ip?: string };
        ip = String(j?.ip || "").trim();
      } else {
        ip = (await res.text()).trim();
      }

      if (ip && /^[0-9a-fA-F:.]{7,45}$/.test(ip)) {
        cachedPublicIp = { ip, fetchedAt: Date.now() };
        return ip;
      }
    } catch {
      // try next fallback endpoint
    }
  }

  cachedPublicIp = { ip: cachedPublicIp.ip, fetchedAt: Date.now() };
  return cachedPublicIp.ip;
}

export function parseChannelIdInput(rawInput: string): string | null {
  const trimmed = (rawInput || "").trim();
  if (!trimmed) return null;
  const direct = trimmed.match(/^(UC[a-zA-Z0-9_-]{16,36})$/);
  if (direct) return direct[1];
  const fromUrl = trimmed.match(/\/channel\/(UC[a-zA-Z0-9_-]{16,36})/);
  if (fromUrl) return fromUrl[1];
  return null;
}

function hydrateProfileRecord(raw: Partial<StudioChromeProfileRecord>): StudioChromeProfileRecord {
  const nowIso = new Date().toISOString();
  const rawBrandList = Array.isArray(raw.brandChannels) ? raw.brandChannels : [];
  const brandMap = new Map<string, StudioBrandChannelRecord>();
  for (const item of rawBrandList) {
    if (!item || typeof item.channelId !== "string" || !item.channelId.trim()) continue;
    brandMap.set(item.channelId, {
      channelId: item.channelId.trim(),
      channelName:
        typeof item.channelName === "string" && item.channelName.trim()
          ? item.channelName.trim()
          : `YouTube Studio (${item.channelId.slice(0, 10)}...)`,
      channelAvatarUrl: item.channelAvatarUrl || null,
      lastSeenAt: item.lastSeenAt || nowIso,
    });
  }
  if (raw.channelId && !brandMap.has(raw.channelId)) {
    brandMap.set(raw.channelId, {
      channelId: raw.channelId,
      channelName: raw.channelName || `YouTube Studio (${raw.channelId.slice(0, 10)}...)`,
      channelAvatarUrl: raw.channelAvatarUrl || null,
      lastSeenAt: nowIso,
    });
  }
  return {
    id: String(raw.id || "profile_1"),
    label: String(raw.label || "ឆានែល Chrome #1"),
    port: typeof raw.port === "number" ? raw.port : STUDIO_CDP_BASE_PORT,
    profileDir: String(raw.profileDir || DEFAULT_STUDIO_PROFILE_DIR),
    proxyServer:
      typeof raw.proxyServer === "string" && raw.proxyServer.trim()
        ? raw.proxyServer.trim()
        : null,
    proxyRotateUrl:
      typeof raw.proxyRotateUrl === "string" && raw.proxyRotateUrl.trim()
        ? raw.proxyRotateUrl.trim()
        : null,
    channelId: raw.channelId || null,
    channelName: raw.channelName || null,
    channelAvatarUrl: raw.channelAvatarUrl || null,
    brandChannels: Array.from(brandMap.values()),
    lastUploadIp: raw.lastUploadIp || null,
    lastUploadedAt: raw.lastUploadedAt || null,
    recentScheduledTimes: Array.isArray(raw.recentScheduledTimes)
      ? raw.recentScheduledTimes.filter((s): s is string => typeof s === "string")
      : [],
    uploadHistory: Array.isArray(raw.uploadHistory) ? raw.uploadHistory : [],
    createdAt: raw.createdAt || nowIso,
  };
}

function createDefaultProfileRecord(): StudioChromeProfileRecord {
  return hydrateProfileRecord({
    id: "profile_1",
    label: "ឆានែល Chrome #1",
    port: STUDIO_CDP_BASE_PORT,
    profileDir: DEFAULT_STUDIO_PROFILE_DIR,
  });
}

function readProfilesRegistry(): StudioChromeProfileRecord[] {
  try {
    if (fs.existsSync(PROFILES_REGISTRY_PATH)) {
      const raw = fs.readFileSync(PROFILES_REGISTRY_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .filter(
            (p) =>
              Boolean(
                p &&
                typeof p.id === "string" &&
                typeof p.port === "number" &&
                typeof p.profileDir === "string"
              )
          )
          .map((p) => hydrateProfileRecord(p));
      }
    }
  } catch {
    // fallback to default profile
  }
  const initial = [createDefaultProfileRecord()];
  writeProfilesRegistry(initial);
  return initial;
}

function writeProfilesRegistry(profiles: StudioChromeProfileRecord[]): void {
  try {
    fs.writeFileSync(PROFILES_REGISTRY_PATH, JSON.stringify(profiles, null, 2), "utf-8");
  } catch {
    // ignore write error
  }
}

export function listStudioChromeProfiles(): StudioChromeProfileRecord[] {
  return readProfilesRegistry();
}

export function getStudioChromeProfile(profileId?: string): StudioChromeProfileRecord {
  const profiles = readProfilesRegistry();
  if (profileId) {
    const matched = profiles.find((p) => p.id === profileId);
    if (matched) return matched;
  }
  return profiles[0];
}

export function listProxyPoolWithAssignments(
  profilesArg?: StudioChromeProfileRecord[]
): StudioProxyPoolItemWithAssignment[] {
  const profiles = profilesArg || readProfilesRegistry();
  const pool = readProxyPool();
  return pool.map((entry) => {
    const owner = profiles.find((p) => p.proxyServer === entry.proxyUrl) || null;
    return {
      ...entry,
      assignedProfileId: owner?.id || null,
      assignedProfileLabel: owner ? owner.channelName || owner.label : null,
    };
  });
}

export function createStudioChromeProfile(
  label: string,
  proxyServer?: string | null,
  autoAssignFromPool = true,
  proxyRotateUrl?: string | null
): StudioChromeProfileRecord {
  const profiles = readProfilesRegistry();
  const usedPorts = new Set(profiles.map((p) => p.port));
  let nextPort = STUDIO_CDP_BASE_PORT;
  while (usedPorts.has(nextPort)) {
    nextPort += 1;
  }

  const nextIndex = profiles.length + 1;
  const id = `profile_${Date.now().toString(36)}_${nextIndex}`;
  const cleanLabel = (label || "").trim().slice(0, 60) || `ឆានែល Chrome #${nextIndex}`;
  let cleanProxy = sanitizeProxyServer(proxyServer);
  let cleanRotateUrl = sanitizeRotateUrl(proxyRotateUrl);

  // Auto-Assign 1 unused proxy from Proxy Pool when user leaves proxy blank (1 Channel = 1 Fixed Dedicated IP)
  if (!cleanProxy && autoAssignFromPool) {
    const usedProxies = new Set(
      profiles.map((p) => p.proxyServer).filter((v): v is string => Boolean(v))
    );
    const picked = pickFirstUnassignedProxyFromPool(usedProxies);
    if (picked) {
      cleanProxy = picked.proxyUrl;
      if (!cleanRotateUrl && picked.rotateUrl) {
        cleanRotateUrl = picked.rotateUrl;
      }
    }
  }

  const profileDir = path.join(STUDIO_PROFILES_ROOT, id);
  fs.mkdirSync(profileDir, { recursive: true });

  const created = hydrateProfileRecord({
    id,
    label: cleanLabel,
    port: nextPort,
    profileDir,
    proxyServer: cleanProxy,
    proxyRotateUrl: cleanRotateUrl,
  });

  writeProfilesRegistry([...profiles, created]);
  return created;
}

export function autoAssignPoolProxiesToUnassignedProfiles(): {
  assignedCount: number;
  unassignedProfilesRemaining: number;
} {
  const profiles = readProfilesRegistry();
  const usedProxies = new Set(
    profiles.map((p) => p.proxyServer).filter((v): v is string => Boolean(v))
  );
  let assignedCount = 0;

  const updated = profiles.map((p) => {
    if (p.proxyServer) return p;
    const picked = pickFirstUnassignedProxyFromPool(usedProxies);
    if (!picked) return p;
    usedProxies.add(picked.proxyUrl);
    assignedCount += 1;
    return {
      ...p,
      proxyServer: picked.proxyUrl,
      proxyRotateUrl: p.proxyRotateUrl || picked.rotateUrl || null,
    };
  });

  if (assignedCount > 0) {
    writeProfilesRegistry(updated);
  }
  const unassignedProfilesRemaining = updated.filter((p) => !p.proxyServer).length;
  return { assignedCount, unassignedProfilesRemaining };
}

export function updateStudioChromeProfile(
  profileId: string,
  patch: { label?: string; proxyServer?: string | null; proxyRotateUrl?: string | null }
): StudioChromeProfileRecord {
  const profiles = readProfilesRegistry();
  const idx = profiles.findIndex((p) => p.id === profileId);
  if (idx < 0) {
    throw new Error("រកមិនឃើញ Chrome Profile នេះទេ។");
  }
  const current = profiles[idx];
  const nextLabel =
    patch.label !== undefined && patch.label.trim()
      ? patch.label.trim().slice(0, 60)
      : current.label;
  const nextProxy =
    patch.proxyServer !== undefined
      ? sanitizeProxyServer(patch.proxyServer)
      : current.proxyServer;
  const nextRotateUrl =
    patch.proxyRotateUrl !== undefined
      ? sanitizeRotateUrl(patch.proxyRotateUrl)
      : current.proxyRotateUrl;

  const updated: StudioChromeProfileRecord = {
    ...current,
    label: nextLabel,
    proxyServer: nextProxy,
    proxyRotateUrl: nextRotateUrl,
  };
  profiles[idx] = updated;
  writeProfilesRegistry(profiles);
  return updated;
}

export function deleteStudioChromeProfile(profileId: string): StudioChromeProfileRecord[] {
  const profiles = readProfilesRegistry();
  if (profiles.length <= 1) {
    throw new Error("ត្រូវរក្សាទុក Chrome Profile យ៉ាងតិច ១!");
  }
  const remaining = profiles.filter((p) => p.id !== profileId);
  if (remaining.length === profiles.length) {
    throw new Error("រកមិនឃើញ Profile ដែលចង់លុបទេ។");
  }
  writeProfilesRegistry(remaining);
  return remaining;
}

export function selectProfileBrandChannel(
  profileId: string,
  channelId: string
): StudioChromeProfileRecord {
  const profiles = readProfilesRegistry();
  const idx = profiles.findIndex((p) => p.id === profileId);
  if (idx < 0) {
    throw new Error("រកមិនឃើញ Chrome Profile នេះទេ។");
  }
  const current = profiles[idx];
  const matched = current.brandChannels.find((bc) => bc.channelId === channelId);
  if (!matched) {
    throw new Error("រកមិនឃើញ Brand Channel នេះក្នុង Profile ទេ។");
  }
  const updated: StudioChromeProfileRecord = {
    ...current,
    channelId: matched.channelId,
    channelName: matched.channelName,
    channelAvatarUrl: matched.channelAvatarUrl,
  };
  profiles[idx] = updated;
  writeProfilesRegistry(profiles);
  return updated;
}

export function addProfileBrandChannel(
  profileId: string,
  rawChannelInput: string,
  customName?: string
): StudioChromeProfileRecord {
  const parsedId = parseChannelIdInput(rawChannelInput);
  if (!parsedId) {
    throw new Error(
      "ទម្រង់ Channel ID / Link មិនត្រឹមត្រូវទេ! សូមដាក់ដូចជា https://studio.youtube.com/channel/UC... ឬ UC..."
    );
  }
  const profiles = readProfilesRegistry();
  const idx = profiles.findIndex((p) => p.id === profileId);
  if (idx < 0) {
    throw new Error("រកមិនឃើញ Chrome Profile នេះទេ។");
  }
  const current = profiles[idx];
  const nowIso = new Date().toISOString();
  const existing = current.brandChannels.find((bc) => bc.channelId === parsedId);
  const resolvedName =
    (customName || "").trim().slice(0, 80) ||
    existing?.channelName ||
    `Brand Channel (${parsedId.slice(0, 10)}...)`;

  const entry: StudioBrandChannelRecord = {
    channelId: parsedId,
    channelName: resolvedName,
    channelAvatarUrl: existing?.channelAvatarUrl || null,
    lastSeenAt: nowIso,
  };

  const nextBrandList = existing
    ? current.brandChannels.map((bc) => (bc.channelId === parsedId ? entry : bc))
    : [...current.brandChannels, entry];

  const updated: StudioChromeProfileRecord = {
    ...current,
    channelId: entry.channelId,
    channelName: entry.channelName,
    channelAvatarUrl: entry.channelAvatarUrl,
    brandChannels: nextBrandList,
  };
  profiles[idx] = updated;
  writeProfilesRegistry(profiles);
  return updated;
}

export function removeProfileBrandChannel(
  profileId: string,
  channelId: string
): StudioChromeProfileRecord {
  const profiles = readProfilesRegistry();
  const idx = profiles.findIndex((p) => p.id === profileId);
  if (idx < 0) {
    throw new Error("រកមិនឃើញ Chrome Profile នេះទេ។");
  }
  const current = profiles[idx];
  const remaining = current.brandChannels.filter((bc) => bc.channelId !== channelId);
  const nextActive =
    current.channelId === channelId ? remaining[0] || null : null;

  const updated: StudioChromeProfileRecord = {
    ...current,
    brandChannels: remaining,
    channelId: current.channelId === channelId ? nextActive?.channelId || null : current.channelId,
    channelName:
      current.channelId === channelId ? nextActive?.channelName || null : current.channelName,
    channelAvatarUrl:
      current.channelId === channelId
        ? nextActive?.channelAvatarUrl || null
        : current.channelAvatarUrl,
  };
  profiles[idx] = updated;
  writeProfilesRegistry(profiles);
  return updated;
}

function updateProfileCachedChannel(
  profileId: string,
  patch: {
    channelId?: string | null;
    channelName?: string | null;
    channelAvatarUrl?: string | null;
  }
): void {
  const profiles = readProfilesRegistry();
  const nowIso = new Date().toISOString();
  let changed = false;
  const next = profiles.map((p) => {
    if (p.id !== profileId) return p;
    const targetId = patch.channelId || p.channelId;
    const existingBrand = targetId
      ? p.brandChannels.find((bc) => bc.channelId === targetId) || null
      : null;
    const sameChannel = !patch.channelId || patch.channelId === p.channelId;

    const incomingIsFallbackName =
      typeof patch.channelName === "string" &&
      (patch.channelName.startsWith("YouTube Studio (") ||
        patch.channelName.startsWith("Brand Channel ("));

    const existingRealName =
      existingBrand?.channelName &&
        !existingBrand.channelName.startsWith("YouTube Studio (") &&
        !existingBrand.channelName.startsWith("Brand Channel (")
        ? existingBrand.channelName
        : sameChannel &&
          p.channelName &&
          !p.channelName.startsWith("YouTube Studio (") &&
          !p.channelName.startsWith("Brand Channel (")
          ? p.channelName
          : null;

    const nextChannelName =
      patch.channelName && !(existingRealName && incomingIsFallbackName)
        ? patch.channelName
        : existingRealName || existingBrand?.channelName || p.channelName;

    const nextAvatar =
      patch.channelAvatarUrl ||
      existingBrand?.channelAvatarUrl ||
      (sameChannel ? p.channelAvatarUrl : null);

    let nextBrandChannels = p.brandChannels;
    let brandChanged = false;
    if (targetId) {
      const updatedBrandEntry: StudioBrandChannelRecord = {
        channelId: targetId,
        channelName:
          nextChannelName || `YouTube Studio (${targetId.slice(0, 10)}...)`,
        channelAvatarUrl: nextAvatar,
        lastSeenAt: nowIso,
      };
      if (existingBrand) {
        if (
          existingBrand.channelName !== updatedBrandEntry.channelName ||
          existingBrand.channelAvatarUrl !== updatedBrandEntry.channelAvatarUrl
        ) {
          brandChanged = true;
          nextBrandChannels = p.brandChannels.map((bc) =>
            bc.channelId === targetId ? updatedBrandEntry : bc
          );
        }
      } else {
        brandChanged = true;
        nextBrandChannels = [...p.brandChannels, updatedBrandEntry];
      }
    }

    if (
      targetId !== p.channelId ||
      nextChannelName !== p.channelName ||
      nextAvatar !== p.channelAvatarUrl ||
      brandChanged
    ) {
      changed = true;
      return {
        ...p,
        channelId: targetId,
        channelName: nextChannelName,
        channelAvatarUrl: nextAvatar,
        brandChannels: nextBrandChannels,
      };
    }
    return p;
  });
  if (changed) {
    writeProfilesRegistry(next);
  }
}

function recordProfileUploadTelemetry(
  profileId: string,
  entry: {
    title: string;
    filename: string;
    youtubeVideoId: string | null;
    publishAt?: string | null;
    usedIp: string | null;
  }
): void {
  const profiles = readProfilesRegistry();
  const nowIso = new Date().toISOString();
  const next = profiles.map((p) => {
    if (p.id !== profileId) return p;
    const historyItem: StudioUploadHistoryEntry = {
      title: entry.title,
      normalizedTitle: normalizeTitleKey(entry.title),
      filename: entry.filename,
      baseKey: normalizeFilenameBaseKey(entry.filename),
      uploadedAt: nowIso,
      youtubeVideoId: entry.youtubeVideoId,
    };
    const nextHistory = [historyItem, ...(p.uploadHistory || [])].slice(0, 200);
    const nextScheduled = entry.publishAt
      ? [entry.publishAt, ...(p.recentScheduledTimes || [])].slice(0, 40)
      : p.recentScheduledTimes || [];
    return {
      ...p,
      lastUploadedAt: nowIso,
      lastUploadIp: entry.usedIp || p.lastUploadIp,
      recentScheduledTimes: nextScheduled,
      uploadHistory: nextHistory,
    };
  });
  writeProfilesRegistry(next);
}

async function computeSafetyGuards(
  activeProfile: StudioChromeProfileRecord,
  allProfiles: StudioChromeProfileRecord[],
  forceRefreshIp = false
): Promise<StudioSafetyGuards> {
  const currentPublicIp = await detectCurrentPublicIp(forceRefreshIp);
  const now = Date.now();
  const otherProfiles = allProfiles.filter((p) => p.id !== activeProfile.id);

  // 1. IP Guard: warn if active profile uses machine IP (no dedicated proxy) and another profile recently uploaded from the exact same IP
  let ipConflictProfileLabel: string | null = null;
  let ipGuardWarning: string | null = null;
  if (!activeProfile.proxyServer && currentPublicIp) {
    const conflicting = otherProfiles.find((other) => {
      if (!other.lastUploadIp || other.lastUploadIp !== currentPublicIp) return false;
      if (!other.lastUploadedAt) return true;
      const age = now - new Date(other.lastUploadedAt).getTime();
      return age <= IP_CONFLICT_WINDOW_MS;
    });
    if (conflicting) {
      ipConflictProfileLabel = conflicting.channelName || conflicting.label;
      ipGuardWarning = `⚠️ IP បច្ចុប្បន្ន (${currentPublicIp}) ដូចគ្នានឹង "${ipConflictProfileLabel}" ដែលទើបផុស! ណែនាំឱ្យបិទ/បើក Airplane Mode លើ Hotspot 4G រួចចុច ↻ ពិនិត្យ IP ឬដាក់ Proxy ដាច់ដោយឡែកសម្រាប់ Profile នេះ។`;
    }
  }

  // 2. Cross-Channel Cooldown Guard: warn if another profile uploaded less than 10 minutes ago
  let cooldownActive = false;
  let cooldownRemainingSeconds = 0;
  let cooldownOtherProfileLabel: string | null = null;
  let cooldownWarning: string | null = null;
  const cooldownMs = CROSS_CHANNEL_COOLDOWN_MINUTES * 60 * 1000;

  let mostRecentOther: { profile: StudioChromeProfileRecord; elapsedMs: number } | null = null;
  for (const other of otherProfiles) {
    if (!other.lastUploadedAt) continue;
    const ts = new Date(other.lastUploadedAt).getTime();
    if (isNaN(ts)) continue;
    const elapsedMs = now - ts;
    if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
      if (!mostRecentOther || elapsedMs < mostRecentOther.elapsedMs) {
        mostRecentOther = { profile: other, elapsedMs };
      }
    }
  }

  if (mostRecentOther) {
    cooldownActive = true;
    cooldownRemainingSeconds = Math.max(
      1,
      Math.ceil((cooldownMs - mostRecentOther.elapsedMs) / 1000)
    );
    const minsLeft = Math.ceil(cooldownRemainingSeconds / 60);
    cooldownOtherProfileLabel =
      mostRecentOther.profile.channelName || mostRecentOther.profile.label;
    cooldownWarning = `⏱️ ឆានែល "${cooldownOtherProfileLabel}" ទើបតែផុសថ្មីៗ! ណែនាំឱ្យរង់ចាំប្រហែល ${minsLeft} នាទីទៀត (ឬប្ដូរ IP) មុនផុសលើ "${activeProfile.channelName || activeProfile.label
      }" ដើម្បីកុំឱ្យជាប់លំនាំផុសជាន់នាទីគ្នា។`;
  }

  // 3. Collect other profiles' future/recent scheduled times for Smart Cross-Channel Stagger
  const otherScheduledTimes: string[] = [];
  for (const other of otherProfiles) {
    for (const iso of other.recentScheduledTimes || []) {
      const ts = new Date(iso).getTime();
      if (!isNaN(ts) && ts > now - 24 * 60 * 60 * 1000) {
        otherScheduledTimes.push(iso);
      }
    }
  }

  return {
    currentPublicIp,
    activeProxyServer: maskProxyForDisplay(activeProfile.proxyServer),
    ipConflictProfileLabel,
    ipGuardWarning,
    cooldownActive,
    cooldownRemainingSeconds,
    cooldownOtherProfileLabel,
    cooldownWarning,
    otherScheduledTimes,
  };
}

export function findSystemBrowserExecutable(): string | null {
  const programFiles = process.env.PROGRAMFILES || "C:\\Program Files";
  const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
  const localAppData = process.env.LOCALAPPDATA || "";

  const candidates = [
    path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
    localAppData
      ? path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe")
      : "",
    path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

async function isCdpAliveOnPort(port: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

async function listProfilesWithLiveStatus(): Promise<StudioChromeProfileWithLive[]> {
  const profiles = readProfilesRegistry();
  const statuses = await Promise.all(
    profiles.map(async (p) => ({
      ...p,
      browserRunning: await isCdpAliveOnPort(p.port),
      proxyDisplayServer: maskProxyForDisplay(p.proxyServer),
    }))
  );
  return statuses;
}

async function connectStudioCdpOnPort(port: number): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  return chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 10000 });
}

function pickStudioPage(browser: Browser): Page | null {
  const contexts = browser.contexts();
  const allPages: Page[] = [];
  for (const ctx of contexts) {
    for (const p of ctx.pages()) {
      allPages.push(p);
    }
  }
  if (allPages.length === 0) return null;

  const studioTab = allPages.find((p) => p.url().includes("studio.youtube.com"));
  if (studioTab) return studioTab;

  const googleTab = allPages.find(
    (p) =>
      p.url().includes("accounts.google.com") || p.url().includes("youtube.com")
  );
  if (googleTab) return googleTab;

  return allPages[0];
}

function runPowerShell(script: string, timeoutMs = 10000): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { timeout: timeoutMs, windowsHide: true },
      (_err, stdout) => {
        resolve(String(stdout || "").trim());
      }
    );
  });
}

function escapePsSingle(val: string): string {
  return val.replace(/'/g, "''");
}

async function bringStudioChromeWindowToFront(port: number): Promise<boolean> {
  if (process.platform !== "win32") return true;
  const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinFocusHelper {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@ -ErrorAction SilentlyContinue
$targets = Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -like '*--remote-debugging-port=${port}*' -and
  $_.CommandLine -notlike '*--type=*'
}
$foundVisible = $false
foreach ($t in $targets) {
  $p = Get-Process -Id $t.ProcessId -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) {
    $h = $p.MainWindowHandle
    if ([WinFocusHelper]::IsIconic($h)) {
      [WinFocusHelper]::ShowWindowAsync($h, 9) | Out-Null
    } else {
      [WinFocusHelper]::ShowWindowAsync($h, 3) | Out-Null
    }
    [WinFocusHelper]::SetForegroundWindow($h) | Out-Null
    $foundVisible = $true
  }
}
if ($foundVisible) { Write-Output 'VISIBLE' } else { Write-Output 'HIDDEN' }
`;
  const out = await runPowerShell(script, 8000);
  return out.includes("VISIBLE");
}

async function isChromeWindowVisibleOnDesktop(port: number): Promise<boolean> {
  if (process.platform !== "win32") return true;
  const script = `
$targets = Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -like '*--remote-debugging-port=${port}*' -and
  $_.CommandLine -notlike '*--type=*'
}
$vis = $false
foreach ($t in $targets) {
  $p = Get-Process -Id $t.ProcessId -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) { $vis = $true }
}
if ($vis) { Write-Output 'VISIBLE' } else { Write-Output 'HIDDEN' }
`;
  const out = await runPowerShell(script, 5000);
  return out.includes("VISIBLE");
}

async function spawnVisibleStudioChrome(
  executable: string,
  profile: StudioChromeProfileRecord,
  overrideUrl?: string
): Promise<void> {
  fs.mkdirSync(profile.profileDir, { recursive: true });

  const proxyFlag = await ensureChromeProxyArgForProfile(
    profile.id,
    profile.port,
    profile.proxyServer
  );
  const startUrl =
    overrideUrl ||
    (profile.channelId
      ? `https://studio.youtube.com/channel/${profile.channelId}`
      : "https://studio.youtube.com");

  if (process.platform === "win32") {
    const rawArgString = [
      `--remote-debugging-port=${profile.port}`,
      `--user-data-dir="${profile.profileDir}"`,
      ...(proxyFlag ? [proxyFlag] : []),
      "--no-first-run",
      "--no-default-browser-check",
      "--new-window",
      "--start-maximized",
      startUrl,
    ].join(" ");
    const psCmd = `Start-Process -FilePath '${escapePsSingle(executable)}' -ArgumentList '${escapePsSingle(rawArgString)}' -WindowStyle Maximized`;
    await runPowerShell(psCmd, 10000);
    return;
  }

  const child = spawn(
    executable,
    [
      `--remote-debugging-port=${profile.port}`,
      `--user-data-dir=${profile.profileDir}`,
      ...(proxyFlag ? [proxyFlag] : []),
      "--no-first-run",
      "--no-default-browser-check",
      "--new-window",
      "--start-maximized",
      startUrl,
    ],
    {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    }
  );
  child.unref();
}

async function spawnSilentBackgroundChrome(
  executable: string,
  profile: StudioChromeProfileRecord,
  overrideChannelId?: string | null
): Promise<void> {
  fs.mkdirSync(profile.profileDir, { recursive: true });

  const proxyFlag = await ensureChromeProxyArgForProfile(
    profile.id,
    profile.port,
    profile.proxyServer
  );
  const effectiveChannelId = overrideChannelId || profile.channelId;
  const startUrl = effectiveChannelId
    ? `https://studio.youtube.com/channel/${effectiveChannelId}`
    : "https://studio.youtube.com";

  if (process.platform === "win32") {
    const rawArgString = [
      `--remote-debugging-port=${profile.port}`,
      `--user-data-dir="${profile.profileDir}"`,
      ...(proxyFlag ? [proxyFlag] : []),
      "--window-size=1440,900",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
      "--no-first-run",
      "--no-default-browser-check",
      "--mute-audio",
      startUrl,
    ].join(" ");
    const psCmd = `Start-Process -FilePath '${escapePsSingle(executable)}' -ArgumentList '${escapePsSingle(rawArgString)}' -WindowStyle Minimized`;
    await runPowerShell(psCmd, 10000);
    return;
  }

  const args = [
    `--remote-debugging-port=${profile.port}`,
    `--user-data-dir=${profile.profileDir}`,
    ...(proxyFlag ? [proxyFlag] : []),
    "--window-size=1440,900",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    startUrl,
  ];

  const child = spawn(executable, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
}

async function closeSilentChromeOnPort(
  browser: Browser | null,
  port: number
): Promise<void> {
  try {
    if (browser) {
      const cdp = await browser.newBrowserCDPSession();
      await cdp.send("Browser.close").catch(() => {});
    }
  } catch {
    // fallback to process cleanup below
  }

  await sleep(900);
  if (await isCdpAliveOnPort(port)) {
    if (process.platform === "win32") {
      const script = `
$targets = Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -like '*--remote-debugging-port=${port}*' -and
  $_.CommandLine -like '*--disable-backgrounding-occluded-windows*'
}
foreach ($t in $targets) {
  Stop-Process -Id $t.ProcessId -Force -ErrorAction SilentlyContinue
}
`;
      await runPowerShell(script, 6000);
    }
  }
}

export async function closeStudioChromeProfile(profileId?: string): Promise<StudioBrowserStatus> {
  const profile = getStudioChromeProfile(profileId);
  if (await isCdpAliveOnPort(profile.port)) {
    let browser: Browser | null = null;
    try {
      browser = await connectStudioCdpOnPort(profile.port);
      const cdp = await browser.newBrowserCDPSession();
      await cdp.send("Browser.close").catch(() => { });
    } catch {
      // ignore
    } finally {
      if (browser) {
        await browser.close().catch(() => { });
      }
    }
    await sleep(800);
  }
  return getStudioBrowserStatus(profile.id, false);
}

export async function launchOrFocusStudioChrome(
  profileId?: string,
  options: { openSwitchAccount?: boolean } = {}
): Promise<StudioBrowserStatus> {
  const profile = getStudioChromeProfile(profileId);
  const executable = findSystemBrowserExecutable();
  const targetUrl = options.openSwitchAccount
    ? "https://www.youtube.com/channel_switcher"
    : profile.channelId
      ? `https://studio.youtube.com/channel/${profile.channelId}`
      : "https://studio.youtube.com";

  if (!executable) {
    const profiles = await listProfilesWithLiveStatus();
    return {
      profileId: profile.id,
      profileLabel: profile.label,
      cdpPort: profile.port,
      browserRunning: false,
      loggedIn: false,
      needsLogin: !profile.channelId,
      readyForSilentPost: Boolean(profile.channelId),
      channelId: profile.channelId,
      channelName: profile.channelName,
      channelAvatarUrl: profile.channelAvatarUrl,
      currentUrl: null,
      browserExecutable: null,
      profileDir: profile.profileDir,
      message:
        "រកមិនឃើញ Google Chrome ឬ Microsoft Edge នៅក្នុងម៉ាស៊ីនទេ។ សូមដំឡើង Google Chrome ជាមុនសិន។",
      profiles,
      proxyPool: listProxyPoolWithAssignments(profiles),
      safetyGuards: await computeSafetyGuards(profile, profiles, false),
    };
  }

  let alreadyRunning = await isCdpAliveOnPort(profile.port);

  // If Chrome is running invisibly (MainWindowHandle === 0, e.g. from a prior hidden background session),
  // close the hidden instance first so we can relaunch a visible window cleanly (keeping 1 Chrome = 1 Channel).
  if (alreadyRunning && !(await isChromeWindowVisibleOnDesktop(profile.port))) {
    await closeStudioChromeProfile(profile.id);
    if (process.platform === "win32" && (await isCdpAliveOnPort(profile.port))) {
      const cleanupHiddenScript = `
$targets = Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -like '*--remote-debugging-port=${profile.port}*' -and
  $_.CommandLine -notlike '*--type=*'
}
foreach ($t in $targets) {
  $p = Get-Process -Id $t.ProcessId -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -eq [IntPtr]::Zero) {
    Stop-Process -Id $t.ProcessId -Force -ErrorAction SilentlyContinue
  }
}
`;
      await runPowerShell(cleanupHiddenScript, 5000);
      await sleep(500);
    }
    alreadyRunning = await isCdpAliveOnPort(profile.port);
  }

  if (!alreadyRunning) {
    await spawnVisibleStudioChrome(executable, profile, targetUrl);

    const deadline = Date.now() + 16000;
    while (Date.now() < deadline) {
      if (await isCdpAliveOnPort(profile.port)) break;
      await sleep(350);
    }
    await sleep(600);
    await bringStudioChromeWindowToFront(profile.port);
  } else {
    let browser: Browser | null = null;
    try {
      browser = await connectStudioCdpOnPort(profile.port);
      let page = pickStudioPage(browser);
      if (!page) {
        const ctx = browser.contexts()[0];
        if (ctx) {
          page = await ctx.newPage();
          await page.goto(targetUrl, {
            waitUntil: "domcontentloaded",
            timeout: 20000,
          });
        }
      } else {
        const url = page.url();
        if (
          options.openSwitchAccount ||
          (!url.includes("studio.youtube.com") &&
            !url.includes("accounts.google.com"))
        ) {
          await page.goto(targetUrl, {
            waitUntil: "domcontentloaded",
            timeout: 20000,
          });
        }
        await page.bringToFront();
      }
      await bringStudioChromeWindowToFront(profile.port);
    } catch {
      // Ignore focus errors; status call below will report actual state
    } finally {
      if (browser) {
        await browser.close().catch(() => { });
      }
    }
  }

  await sleep(700);
  const finalStatus = await getStudioBrowserStatus(profile.id, false);
  if (
    finalStatus.browserRunning &&
    !(await isChromeWindowVisibleOnDesktop(profile.port))
  ) {
    return {
      ...finalStatus,
      message:
        "⚠️ Server ពេលនេះកំពុងរត់ក្នុង AI Background Sandbox (លាក់ផ្ទាំង) ទើប Windows មិនបង្ហាញផ្ទាំង Chrome លើអេក្រង់! សូមចុច Double-Click លើ Start-Studio-Desktop.bat ដើម្បីបើក Desktop Mode នោះផ្ទាំង Chrome Login នឹងលោតឡើងភ្លាមៗ!",
    };
  }
  return finalStatus;
}

export async function getStudioBrowserStatus(
  profileId?: string,
  forceRefreshIp = false
): Promise<StudioBrowserStatus> {
  const profile = getStudioChromeProfile(profileId);
  const executable = findSystemBrowserExecutable();
  const alive = await isCdpAliveOnPort(profile.port);
  if (!alive) {
    const profiles = await listProfilesWithLiveStatus();
    const hasSaved = Boolean(profile.channelId);
    return {
      profileId: profile.id,
      profileLabel: profile.label,
      cdpPort: profile.port,
      browserRunning: false,
      loggedIn: false,
      needsLogin: !hasSaved,
      readyForSilentPost: hasSaved,
      channelId: profile.channelId,
      channelName: profile.channelName,
      channelAvatarUrl: profile.channelAvatarUrl,
      currentUrl: null,
      browserExecutable: executable,
      profileDir: profile.profileDir,
      message: hasSaved
        ? `🤫 ឆានែល "${profile.channelName || profile.label}" រួចរាល់សម្រាប់ Post BG (0 MB RAM) — មិនបាច់បើក Chrome ទេ!`
        : `🔑 Profile "${profile.label}" (Port ${profile.port}) មិនទាន់ Login លើកដំបូងទេ — ចុច '🔑 Login លើកដំបូង' ម្ដងគត់!`,
      profiles,
      proxyPool: listProxyPoolWithAssignments(profiles),
      safetyGuards: await computeSafetyGuards(profile, profiles, forceRefreshIp),
    };
  }

  let browser: Browser | null = null;
  try {
    browser = await connectStudioCdpOnPort(profile.port);
    const page = pickStudioPage(browser);
    if (!page) {
      const profiles = await listProfilesWithLiveStatus();
      return {
        profileId: profile.id,
        profileLabel: profile.label,
        cdpPort: profile.port,
        browserRunning: true,
        loggedIn: false,
        needsLogin: !profile.channelId,
        readyForSilentPost: Boolean(profile.channelId),
        channelId: profile.channelId,
        channelName: profile.channelName,
        channelAvatarUrl: profile.channelAvatarUrl,
        currentUrl: null,
        browserExecutable: executable,
        profileDir: profile.profileDir,
        message: "Chrome កំពុងបើក ប៉ុន្តែមិនទាន់មានផ្ទាំង YouTube Studio ទេ។",
        profiles,
        proxyPool: listProxyPoolWithAssignments(profiles),
        safetyGuards: await computeSafetyGuards(profile, profiles, forceRefreshIp),
      };
    }

    let currentUrl = page.url();
    const isAuthPage =
      currentUrl.includes("accounts.google.com") ||
      currentUrl.includes("ServiceLogin") ||
      currentUrl.includes("/signin");

    if (isAuthPage) {
      const profiles = await listProfilesWithLiveStatus();
      const visibleOnDesktop = await isChromeWindowVisibleOnDesktop(profile.port);
      return {
        profileId: profile.id,
        profileLabel: profile.label,
        cdpPort: profile.port,
        browserRunning: true,
        loggedIn: false,
        needsLogin: true,
        readyForSilentPost: false,
        channelId: profile.channelId,
        channelName: profile.channelName,
        channelAvatarUrl: profile.channelAvatarUrl,
        currentUrl,
        browserExecutable: executable,
        profileDir: profile.profileDir,
        message: visibleOnDesktop
          ? `🔑 សូម Login ឆានែល YouTube ក្នុងផ្ទាំង Chrome (${profile.label}) — ពេលចប់ App នឹងបិទ Chrome វិញស្វ័យប្រវត្តិ (0 MB RAM)!`
          : `⚠️ Server បច្ចុប្បន្នរត់ក្នុង Background AI ទើប Chrome (${profile.label}) មិនលោតលើអេក្រង់ — សូមចុច Icon "YouTube Studio Pro" លើ Desktop ម្ដង ដើម្បីឱ្យផ្ទាំង Chrome លោតឃើញភ្លាមៗ!`,
        profiles,
        proxyPool: listProxyPoolWithAssignments(profiles),
        safetyGuards: await computeSafetyGuards(profile, profiles, forceRefreshIp),
      };
    }

    // If user just finished Google Login or Brand Channel Switcher and landed on youtube.com homepage,
    // automatically hop to studio.youtube.com so channel ID/name/avatar are captured immediately!
    if (
      !currentUrl.includes("studio.youtube.com") &&
      currentUrl.includes("youtube.com") &&
      !currentUrl.includes("channel_switcher")
    ) {
      const signedInOnMainYt = await page
        .evaluate(() =>
          Boolean(
            document.querySelector(
              "#avatar-btn, button#avatar-btn, ytd-topbar-menu-button-renderer img#img"
            )
          )
        )
        .catch(() => false);
      if (signedInOnMainYt) {
        await page
          .goto("https://studio.youtube.com", {
            waitUntil: "domcontentloaded",
            timeout: 15000,
          })
          .catch(() => {});
        await sleep(1200);
        currentUrl = page.url();
      }
    }

    const channelMatch = currentUrl.match(/studio\.youtube\.com\/channel\/(UC[a-zA-Z0-9_-]+)/);
    let channelId = channelMatch ? channelMatch[1] : null;
    let channelName: string | null = null;
    let channelAvatarUrl: string | null = null;
    let studioReady = false;
    let unsupportedBrowser = false;

    if (currentUrl.includes("studio.youtube.com")) {
      const meta = await page
        .evaluate(() => {
          const nameSelectors = [
            "#entity-name",
            "ytcp-navigation-drawer #entity-name",
            ".entity-name.ytcp-navigation-drawer",
            "ytcp-entity-page #entity-name",
          ];
          let name = "";
          for (const sel of nameSelectors) {
            const el = document.querySelector(sel);
            const txt = el?.textContent?.trim();
            if (txt) {
              name = txt;
              break;
            }
          }

          const avatarSelectors = [
            "ytcp-navigation-drawer img#avatar",
            "#avatar-btn img",
            "yt-img-shadow#avatar img",
            "img.ytcp-navigation-drawer",
          ];
          let avatar = "";
          for (const sel of avatarSelectors) {
            const img = document.querySelector(sel) as HTMLImageElement | null;
            if (img?.src && img.src.startsWith("http")) {
              avatar = img.src;
              break;
            }
          }

          let foundChannelId = "";
          const canonicalLink = document.querySelector(
            'a[href*="/channel/UC"]'
          ) as HTMLAnchorElement | null;
          if (canonicalLink?.href) {
            const m = canonicalLink.href.match(/\/channel\/(UC[a-zA-Z0-9_-]+)/);
            if (m) foundChannelId = m[1];
          }

          const hasStudioApp = Boolean(
            document.querySelector(
              'ytcp-app, ytcp-entity-page, button[aria-label="Create"], #create-icon, #entity-name'
            )
          );
          const bodyLower = (document.body?.innerText || "").toLowerCase();
          const isUnsupported =
            document.readyState === "complete" &&
            !hasStudioApp &&
            bodyLower.includes("unsupported browser");

          return { name, avatar, foundChannelId, hasStudioApp, isUnsupported };
        })
        .catch(() => ({
          name: "",
          avatar: "",
          foundChannelId: "",
          hasStudioApp: false,
          isUnsupported: false,
        }));

      if (meta.name) channelName = meta.name;
      if (meta.avatar) channelAvatarUrl = meta.avatar;
      if (!channelId && meta.foundChannelId) channelId = meta.foundChannelId;
      studioReady = meta.hasStudioApp;
      unsupportedBrowser = meta.isUnsupported;
    }

    const loggedIn = Boolean(
      currentUrl.includes("studio.youtube.com") &&
        !unsupportedBrowser &&
        (channelId || channelName) &&
        (studioReady || Boolean(channelName))
    );

    const matchedBrand = channelId
      ? profile.brandChannels.find((bc) => bc.channelId === channelId) || null
      : null;
    const sameCachedChannel = Boolean(channelId && profile.channelId === channelId);
    const displayName =
      channelName ||
      matchedBrand?.channelName ||
      (sameCachedChannel ? profile.channelName : null) ||
      (channelId ? `YouTube Studio (${channelId.slice(0, 10)}...)` : profile.channelName);
    const displayAvatar =
      channelAvatarUrl ||
      matchedBrand?.channelAvatarUrl ||
      (sameCachedChannel ? profile.channelAvatarUrl : null);

    if (loggedIn) {
      updateProfileCachedChannel(profile.id, {
        channelId,
        channelName: displayName,
        channelAvatarUrl: displayAvatar,
      });
    }

    const profiles = await listProfilesWithLiveStatus();
    const freshProfile = profiles.find((p) => p.id === profile.id) || profile;

    return {
      profileId: profile.id,
      profileLabel: profile.label,
      cdpPort: profile.port,
      browserRunning: true,
      loggedIn,
      needsLogin: !loggedIn && !freshProfile.channelId,
      readyForSilentPost: Boolean(loggedIn || freshProfile.channelId),
      channelId,
      channelName: displayName,
      channelAvatarUrl: displayAvatar,
      currentUrl,
      browserExecutable: executable,
      profileDir: profile.profileDir,
      message: unsupportedBrowser
        ? `❌ YouTube Studio បដិសេធ Browser (${profile.label}) ថា Unsupported Browser — សូមបិទហើយបើក Chrome ស្ដង់ដារឡើងវិញ!`
        : loggedIn
        ? `✅ ភ្ជាប់ Chrome Studio ពិត (${profile.label}) ជោគជ័យ៖ ${displayName || channelId}`
        : currentUrl.includes("channel_switcher")
        ? `🔄 សូមចុចជ្រើស Brand Channel ក្នុងផ្ទាំង Chrome (${profile.label}) រួចបើក YouTube Studio...`
        : `កំពុងរង់ចាំ YouTube Studio ផ្ទុករួចរាល់ ឬ Login ក្នុង Chrome (${profile.label})...`,
      profiles,
      proxyPool: listProxyPoolWithAssignments(profiles),
      safetyGuards: await computeSafetyGuards(freshProfile, profiles, forceRefreshIp),
    };
  } catch (err: unknown) {
    const profiles = await listProfilesWithLiveStatus();
    const hasSaved = Boolean(profile.channelId);
    return {
      profileId: profile.id,
      profileLabel: profile.label,
      cdpPort: profile.port,
      browserRunning: false,
      loggedIn: false,
      needsLogin: !hasSaved,
      readyForSilentPost: hasSaved,
      channelId: profile.channelId,
      channelName: profile.channelName,
      channelAvatarUrl: profile.channelAvatarUrl,
      currentUrl: null,
      browserExecutable: executable,
      profileDir: profile.profileDir,
      message:
        err instanceof Error
          ? `មិនអាចភ្ជាប់ទៅ Chrome Studio បានទេ៖ ${err.message}`
          : "មិនអាចភ្ជាប់ទៅ Chrome Studio បានទេ",
      profiles,
      proxyPool: listProxyPoolWithAssignments(profiles),
      safetyGuards: await computeSafetyGuards(profile, profiles, forceRefreshIp),
    };
  } finally {
    if (browser) {
      await browser.close().catch(() => { });
    }
  }
}

export function resolveLocalVideoFileForStudio(
  source: StudioBrowserUploadItem["source"],
  filename: string
): string | null {
  const safeName = path.basename(filename);
  const baseDir =
    source === "clipper"
      ? CLIPPER_OUTPUT_DIR
      : source === "clipper_root"
        ? CLIPPER_PROJECT_DIR
        : DOWNLOADS_DIR;
  const fullPath = path.resolve(baseDir, safeName);
  if (!fullPath.startsWith(path.resolve(baseDir))) return null;
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

export function safelyCleanupTempVideoFile(videoFilePath: string): boolean {
  try {
    const resolvedPath = path.resolve(videoFilePath);
    const allowedCleanupRoots = [
      path.resolve(DOWNLOADS_DIR),
      path.resolve(CLIPPER_OUTPUT_DIR),
    ];
    const isInsideAllowed = allowedCleanupRoots.some((root) =>
      resolvedPath.startsWith(root + path.sep)
    );
    if (!isInsideAllowed || !fs.existsSync(resolvedPath)) return false;

    fs.unlinkSync(resolvedPath);
    if (path.basename(resolvedPath).startsWith("final_")) {
      const metaPath = resolvedPath.replace(/\.[^/.]+$/, ".info.json");
      if (fs.existsSync(metaPath)) {
        fs.unlinkSync(metaPath);
      }
    }
    return true;
  } catch {
    return false;
  }
}

const ENGLISH_SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function formatDateMatchingSample(targetDate: Date, sampleText: string): string {
  const sample = (sampleText || "").trim();
  const year = targetDate.getFullYear();
  const monthIdx = targetDate.getMonth();
  const monthNum = monthIdx + 1;
  const day = targetDate.getDate();
  const mm = String(monthNum).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  const monShort = ENGLISH_SHORT_MONTHS[monthIdx];

  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(sample)) {
    return `${year}-${mm}-${dd}`;
  }
  if (/^\d{1,2}\s+[A-Za-z]{3,}\s+\d{4}$/.test(sample)) {
    return `${day} ${monShort} ${year}`;
  }
  if (/^[A-Za-z]{3,}\s+\d{1,2},?\s+\d{4}$/.test(sample)) {
    return `${monShort} ${day}, ${year}`;
  }
  const slashMatch = sample.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    if (first > 12) {
      return `${dd}/${mm}/${year}`;
    }
    return `${mm}/${dd}/${year}`;
  }
  return `${monShort} ${day}, ${year}`;
}

function formatTimeMatchingSample(targetDate: Date, sampleText: string): string {
  const sample = (sampleText || "").trim();
  const hours24 = targetDate.getHours();
  const minutes = String(targetDate.getMinutes()).padStart(2, "0");

  if (/\b(AM|PM)\b/i.test(sample)) {
    const ampm = hours24 >= 12 ? "PM" : "AM";
    const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
    return `${hours12}:${minutes} ${ampm}`;
  }

  return `${String(hours24).padStart(2, "0")}:${minutes}`;
}

async function readYouTubeStudioError(page: Page): Promise<string | null> {
  return page
    .evaluate(() => {
      const errorSelectors = [
        "ytcp-uploads-dialog .error-short",
        "ytcp-uploads-dialog .error-details",
        "ytcp-uploads-dialog .error-area",
        "ytcp-video-upload-progress .error-label",
        "ytcp-uploads-dialog .error-message",
        "ytcp-banner[type='error']",
      ];
      const parts: string[] = [];
      for (const sel of errorSelectors) {
        const els = Array.from(document.querySelectorAll(sel));
        for (const el of els) {
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || rect.height === 0) {
            continue;
          }
          const txt = el.textContent?.replace(/\s+/g, " ").trim();
          if (txt && txt.length > 2 && !parts.includes(txt)) {
            parts.push(txt);
          }
        }
      }
      return parts.length > 0 ? parts.join(" — ").slice(0, 320) : null;
    })
    .catch(() => null);
}

async function waitForFileUploadTransferDone(
  page: Page,
  maxWaitMs = 900000,
  onProgress?: (label: string) => void
): Promise<{ transferCompleted: boolean; lastLabel: string; errorMessage: string | null }> {
  const deadline = Date.now() + maxWaitMs;
  let lastLabel = "";
  let consecutiveNonUploading = 0;

  let lastLoggedLabel = "";
  let ticks = 0;

  while (Date.now() < deadline) {
    ticks += 1;

    // Check real YouTube Studio error banners immediately so we never hang silently
    const studioErr = await readYouTubeStudioError(page);
    if (studioErr) {
      return { transferCompleted: false, lastLabel, errorMessage: studioErr };
    }

    const labelText = await page
      .evaluate(() => {
        const selectors = [
          "ytcp-video-upload-progress .progress-label",
          ".progress-label.ytcp-video-upload-progress",
          "span.progress-label",
        ];
        for (const sel of selectors) {
          const el = document.querySelector(sel);
          const txt = el?.textContent?.trim();
          if (txt) return txt;
        }
        return "";
      })
      .catch(() => "");

    if (labelText) {
      lastLabel = labelText;
      if (
        labelText !== lastLoggedLabel &&
        (ticks === 1 || ticks % 4 === 0 || !labelText.toLowerCase().includes("uploading"))
      ) {
        lastLoggedLabel = labelText;
        console.log(`[StudioBrowser] Upload status: ${labelText}`);
        onProgress?.(labelText);
      }
    }

    const lower = labelText.toLowerCase();
    const isFatalLabel =
      lower.includes("interrupted") ||
      lower.includes("abandoned") ||
      lower.includes("daily upload limit") ||
      lower.includes("failed") ||
      lower.includes("invalid") ||
      lower.includes("too long") ||
      lower.includes("duplicate");
    if (isFatalLabel) {
      return {
        transferCompleted: false,
        lastLabel,
        errorMessage: `YouTube Studio រាយការណ៍បញ្ហា៖ ${labelText}`,
      };
    }

    const stillUploadingBytes =
      (lower.includes("uploading") && lower.includes("%")) ||
      lower.includes("% uploaded") ||
      lower.includes("left") ||
      (labelText.includes("កំពុងបង្ហោះ") && labelText.includes("%"));

    const clearlyUploaded =
      lower.includes("processing") ||
      lower.includes("checks") ||
      lower.includes("upload complete") ||
      lower.includes("finished") ||
      lower.includes("sd") ||
      lower.includes("hd") ||
      labelText.includes("កំពុងដំណើរការ") ||
      labelText.includes("ការពិនិត្យ");

    if (clearlyUploaded && !stillUploadingBytes) {
      return { transferCompleted: true, lastLabel, errorMessage: null };
    }

    if (!stillUploadingBytes && labelText.length > 0) {
      consecutiveNonUploading += 1;
      if (consecutiveNonUploading >= 3) {
        return { transferCompleted: true, lastLabel, errorMessage: null };
      }
    } else {
      consecutiveNonUploading = 0;
    }

    await sleep(1500);
  }

  return {
    transferCompleted: false,
    lastLabel,
    errorMessage: `រង់ចាំ Upload លើសពេលកំណត់ (${Math.round(
      maxWaitMs / 60000
    )} នាទី) — ស្ថានភាពចុងក្រោយ៖ ${lastLabel || "គ្មានការឆ្លើយតប"}`,
  };
}

async function extractUploadedVideoLink(
  page: Page
): Promise<{ youtubeVideoId: string | null; youtubeUrl: string | null }> {
  const found = await page
    .evaluate(() => {
      const anchors = Array.from(
        document.querySelectorAll('a[href*="youtu.be/"], a[href*="youtube.com/watch"]')
      ) as HTMLAnchorElement[];
      for (const a of anchors) {
        if (a.href) return a.href;
      }
      return "";
    })
    .catch(() => "");

  if (!found) return { youtubeVideoId: null, youtubeUrl: null };
  const shortMatch = found.match(/youtu\.be\/([a-zA-Z0-9_-]{6,})/);
  const watchMatch = found.match(/[?&]v=([a-zA-Z0-9_-]{6,})/);
  const youtubeVideoId = shortMatch?.[1] || watchMatch?.[1] || null;
  return { youtubeVideoId, youtubeUrl: found };
}

async function attachLocalFileViaCdp(
  page: Page,
  filePath: string,
  containerSelector: string
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable").catch(() => { });
    const escapedSel = JSON.stringify(containerSelector);
    const evalRes = await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const findInput = (root) => {
          if (!root) return null;
          const direct = root.querySelector('input[type="file"]');
          if (direct) return direct;
          const all = root.querySelectorAll('*');
          for (let i = 0; i < all.length; i++) {
            const sr = all[i].shadowRoot;
            if (sr) {
              const found = findInput(sr);
              if (found) return found;
            }
          }
          return null;
        };
        const host = document.querySelector(${escapedSel});
        return findInput(host) || (host && host.shadowRoot ? findInput(host.shadowRoot) : null) || findInput(document);
      })()`,
      returnByValue: false,
    });

    const objectId = evalRes.result?.objectId;
    if (!objectId) {
      throw new Error(`រកមិនឃើញ input[type="file"] ក្នុង ${containerSelector} ទេ!`);
    }

    await cdp.send("DOM.setFileInputFiles", {
      files: [path.resolve(filePath)],
      objectId,
    });
  } finally {
    await cdp.detach().catch(() => { });
  }
}

export async function uploadItemsViaStudioBrowser(
  items: StudioBrowserUploadItem[],
  options: {
    pauseBeforePublish?: boolean;
    silentBackground?: boolean;
    profileId?: string;
    targetChannelId?: string | null;
    batchDelayRangeSec?: [number, number];
    onLog?: (event: StudioLogEvent) => void;
  } = {}
): Promise<{
  results: StudioBrowserUploadResult[];
  errors: Array<{ localId: string; title: string; error: string }>;
  channelName: string | null;
  profileLabel: string;
}> {
  const pauseBeforePublish = Boolean(options.pauseBeforePublish);
  const silentBackground = Boolean(options.silentBackground) && !pauseBeforePublish;
  const [minDelaySec, maxDelaySec] = options.batchDelayRangeSec || [25, 60];
  const minDelayMs = Math.max(2, Math.min(300, minDelaySec)) * 1000;
  const maxDelayMs = Math.max(minDelayMs, Math.min(360, maxDelaySec) * 1000);

  const emit = (level: StudioLogLevel, step: string, message: string) => {
    const ev: StudioLogEvent = { time: formatNowTime(), level, step, message };
    console.log(`[StudioBrowser][${step}] ${message}`);
    options.onLog?.(ev);
  };

  const activeProfile = getStudioChromeProfile(options.profileId);
  const expectedChannelId =
    (options.targetChannelId && options.targetChannelId.trim()) || activeProfile.channelId;
  const expectedBrandRecord = expectedChannelId
    ? activeProfile.brandChannels.find((bc) => bc.channelId === expectedChannelId) || null
    : null;
  const expectedChannelName =
    expectedBrandRecord?.channelName || activeProfile.channelName || activeProfile.label;

  let launchedSilentChrome = false;
  let browser: Browser | null = null;
  const results: StudioBrowserUploadResult[] = [];
  const errors: Array<{ localId: string; title: string; error: string }> = [];
  let resolvedChannelName: string | null = expectedChannelName;

  let verifiedProxyExitIp: string | null = null;

  try {
    // -1. Fail-Closed Dedicated Proxy Verification + Optional 4G Rotate IP Link (never leak Wi-Fi IP if proxy is dead!)
    if (activeProfile.proxyServer) {
      if (activeProfile.proxyRotateUrl) {
        emit("step", "PROXY", "🔄 កំពុងហៅ Rotate IP Link ដើម្បីប្ដូរ IP 4G Proxy ថ្មី...");
        const rot = await triggerProxyRotateUrl(activeProfile.proxyRotateUrl);
        if (rot.ok) {
          emit("info", "PROXY", "✅ បានប្ដូរ IP Proxy ហើយ — រង់ចាំ 3 វិនាទីឱ្យ Proxy មានស្ថេរភាព...");
          await sleep(3000);
        } else {
          emit("warn", "PROXY", `⚠️ Rotate Link មានបញ្ហា (${rot.message}) — បន្តតេស្ត IP Proxy...`);
        }
      }

      emit(
        "step",
        "PROXY",
        `🔒 កំពុងតេស្ត Proxy ដាច់ដោយឡែក (${maskProxyForDisplay(activeProfile.proxyServer)}) មុនបើក Chrome...`
      );
      const pxCheck = await testProxyServer(activeProfile.proxyServer, 9000);
      if (!pxCheck.ok) {
        const pxErr = `Proxy របស់ "${activeProfile.label}" មិនដំណើរការ (${pxCheck.error}) — ផ្អាកផុសភ្លាមដើម្បីការពារកុំឱ្យធ្លាយប្រើ IP Wi-Fi ជាន់ឆានែលផ្សេង!`;
        emit("error", "PROXY", `❌ ${pxErr}`);
        throw new Error(pxErr);
      }
      verifiedProxyExitIp = pxCheck.exitIp;
      emit(
        "success",
        "PROXY",
        `✅ Proxy ដំណើរការល្អ ១០០%៖ IP ចេញពិត ${pxCheck.exitIp} (${pxCheck.latencyMs}ms)`
      );
    }

    // 0. If Silent Background Mode is ON and Chrome is closed, launch real Chrome minimized automatically (0 Explorer / 0 .bat needed!)
    const wasAlreadyOpen = await isCdpAliveOnPort(activeProfile.port);
    if (!wasAlreadyOpen && silentBackground) {
      const executable = findSystemBrowserExecutable();
      if (!executable) {
        const msg = "រកមិនឃើញ Google Chrome ឬ Microsoft Edge នៅក្នុងម៉ាស៊ីនទេ!";
        emit("error", "CHROME", `❌ ${msg}`);
        throw new Error(msg);
      }
      emit(
        "step",
        "CHROME",
        `🤫 កំពុងបើក Chrome ស្ងាត់ៗនៅ Background (Minimized · ${activeProfile.label} ➔ "${expectedChannelName}" · Port ${activeProfile.port}) — មិនលោតផ្ទាំង និងនឹងបិទវិញស្វ័យប្រវត្តិក្រោយចប់!`
      );
      await spawnSilentBackgroundChrome(executable, activeProfile, expectedChannelId);
      launchedSilentChrome = true;

      const cdpDeadline = Date.now() + 18000;
      let ready = false;
      while (Date.now() < cdpDeadline) {
        if (await isCdpAliveOnPort(activeProfile.port)) {
          ready = true;
          break;
        }
        await sleep(350);
      }
      if (!ready) {
        const msg = `Chrome Background មិនឆ្លើយតបលើ Port ${activeProfile.port} ក្នុង 18 វិនាទី (អាចមាន Chrome ផ្សេងកំពុងចាក់សោរ Profile នេះ)!`;
        emit("error", "CHROME", `❌ ${msg}`);
        throw new Error(msg);
      }

      // Wait for YouTube Studio to finish initial auth/hydration (/channel/UC... or accounts.google.com)
      emit("info", "LOGIN", "⏳ កំពុងផ្ទៀងផ្ទាត់សិទ្ធិ Login ឆានែល YouTube Studio...");
      const studioDeadline = Date.now() + 28000;
      let consecutiveUnsupported = 0;
      while (Date.now() < studioDeadline) {
        const probe = await getStudioBrowserStatus(activeProfile.id, false);
        if (probe.loggedIn) break;
        if (probe.message.includes("Unsupported Browser")) {
          consecutiveUnsupported += 1;
          if (consecutiveUnsupported >= 5) break;
        } else {
          consecutiveUnsupported = 0;
        }
        if (
          probe.currentUrl &&
          (probe.currentUrl.includes("accounts.google.com") ||
            probe.currentUrl.includes("ServiceLogin"))
        ) {
          break;
        }
        await sleep(1000);
      }
    } else if (wasAlreadyOpen) {
      emit(
        "info",
        "CHROME",
        `🌐 ឃើញ Chrome (${activeProfile.label} · Port ${activeProfile.port}) កំពុងបើកស្រាប់ — ភ្ជាប់ផ្ទាល់!`
      );
    }

    const status = await getStudioBrowserStatus(activeProfile.id, false);
    resolvedChannelName = status.channelName || expectedChannelName;

    if (!status.browserRunning || !status.loggedIn || !status.channelId) {
      const loginErr = status.message.includes("Unsupported Browser")
        ? status.message
        : status.browserRunning
        ? `YouTube ទាមទារ Login ឬ 2FA ឡើងវិញលើ ${status.profileLabel} (${
            status.currentUrl || "មិនទាន់ចូល YouTube Studio"
          }) — សូមចុច '🔑 Login ឡើងវិញ' ដើម្បី Login ម្ដងសិន រួចបិទ Chrome វិញ!`
        : `Chrome Profile "${status.profileLabel}" មិនទាន់បានបើកទេ — សូមបើកជម្រើស '🤫 ផុសស្ងាត់ៗនៅ Background' ឬចុច '🔑 Login លើកដំបូង'!`;
      emit("error", "LOGIN", `❌ ${loginErr}`);
      throw new Error(loginErr);
    }

    emit(
      "success",
      "LOGIN",
      `✅ ភ្ជាប់ឆានែល YouTube ពិតជោគជ័យ៖ "${status.channelName || status.channelId}" (${
        verifiedProxyExitIp
          ? `Proxy IP: ${verifiedProxyExitIp}`
          : activeProfile.proxyServer
          ? `Proxy: ${maskProxyForDisplay(activeProfile.proxyServer)}`
          : `Wi-Fi IP: ${status.safetyGuards.currentPublicIp || "N/A"}`
      })`
    );

    const usedIpForTelemetry = verifiedProxyExitIp
      ? `proxy:${verifiedProxyExitIp}`
      : activeProfile.proxyServer
      ? `proxy:${maskProxyForDisplay(activeProfile.proxyServer)}`
      : status.safetyGuards.currentPublicIp;

    browser = await connectStudioCdpOnPort(status.cdpPort);
    const page = pickStudioPage(browser);
    if (!page) {
      const msg = `រកមិនឃើញផ្ទាំង YouTube Studio ក្នុង Chrome (${status.profileLabel}) ទេ។`;
      emit("error", "CHROME", `❌ ${msg}`);
      throw new Error(msg);
    }

    if (!launchedSilentChrome) {
      await page.bringToFront();
      await bringStudioChromeWindowToFront(status.cdpPort);
    }

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      let tempPulledRemoteVideoPath: string | null = null;
      let videoFilePath = resolveLocalVideoFileForStudio(item.source, item.filename);
      if (!videoFilePath) {
        emit(
          "info",
          "FILE",
          `🌐 កំពុងទាញឃ្លីប "${item.filename}" ពី PC Server មកបង្ហោះជាបណ្ដោះអាសន្ន (មិនស៊ី Storage)...`
        );
        tempPulledRemoteVideoPath = await downloadRemoteMediaToTempFile(
          item.source,
          item.filename,
          DOWNLOADS_DIR
        );
        if (tempPulledRemoteVideoPath) {
          videoFilePath = tempPulledRemoteVideoPath;
        }
      }
      if (!videoFilePath) {
        const msg = `រកមិនឃើញឯកសារវីដេអូក្នុងម៉ាស៊ីន ឬលើ PC Server៖ ${item.filename}`;
        emit("error", "FILE", `❌ [វីដេអូ ${idx + 1}/${items.length}] ${msg}`);
        errors.push({ localId: item.id, title: item.title, error: msg });
        continue;
      }

      const fileSizeMb = (fs.statSync(videoFilePath).size / (1024 * 1024)).toFixed(1);
      emit(
        "step",
        "START",
        `🎬 [វីដេអូ ${idx + 1}/${items.length}] ចាប់ផ្ដើមបង្ហោះ "${item.title}" (${item.filename} · ${fileSizeMb} MB)`
      );

      const hasSchedule = Boolean(item.publishAt);
      let scheduleDate: Date | null = null;
      if (hasSchedule && item.publishAt) {
        const dt = new Date(item.publishAt);
        if (isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
          const msg = "ម៉ោងកំណត់ផុស (Schedule) ត្រូវតែស្ថិតនៅក្នុងអនាគត!";
          emit("error", "SCHEDULE", `❌ ${msg}`);
          errors.push({ localId: item.id, title: item.title, error: msg });
          continue;
        }
        scheduleDate = dt;
      }

      let tempThumbPath: string | null = null;

      try {
        // 1. Ensure we are on the EXACT selected channel (supports Brand Channels + Wrong-Channel Shield!)
        const targetIdForUpload = expectedChannelId || status.channelId;
        const channelHomeUrl = `https://studio.youtube.com/channel/${targetIdForUpload}`;
        if (!page.url().includes(`studio.youtube.com/channel/${targetIdForUpload}`)) {
          emit(
            "info",
            "CHANNEL",
            `🔀 កំពុងបើកផ្ទាំង YouTube Studio របស់ឆានែល "${expectedChannelName}" (${targetIdForUpload})...`
          );
          await page.goto(channelHomeUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
          await humanPause(1800, 2600);
        }

        if (
          page.url().includes("accounts.google.com") ||
          page.url().includes("ServiceLogin")
        ) {
          throw new Error(
            `Google/YouTube ទាមទារផ្ទៀងផ្ទាត់គណនី (Login / 2FA) នៅ ${page.url()} — សូមចុច '🔑 Login ឡើងវិញ' ដើម្បី Login ម្ដងទៀត!`
          );
        }

        // Strict Wrong-Channel Shield: abort BEFORE attaching any video if YouTube Studio redirected to another channel!
        const actualChannelMatch = page
          .url()
          .match(/studio\.youtube\.com\/channel\/(UC[a-zA-Z0-9_-]+)/);
        const actualLoadedChannelId = actualChannelMatch ? actualChannelMatch[1] : null;
        if (
          expectedChannelId &&
          actualLoadedChannelId &&
          actualLoadedChannelId !== expectedChannelId
        ) {
          throw new Error(
            `ការពារផុសច្រឡំឆានែល! បងបានជ្រើសឆានែល "${expectedChannelName}" (${expectedChannelId}) ប៉ុន្តែ YouTube Studio បែរជាបើកឆានែលផ្សេង (${actualLoadedChannelId}) — សូមបើក Chrome ចុច Switch Account ទៅឆានែលនោះម្ដងសិន!`
          );
        }
        if (expectedChannelId) {
          emit(
            "success",
            "CHANNEL",
            `🛡️ ផ្ទៀងផ្ទាត់ឆានែលគោលដៅត្រឹមត្រូវ ១០០%៖ "${expectedChannelName}" (${expectedChannelId})`
          );
        }

        // 2. Open the YouTube Studio Upload Dialog cleanly via "+ Create" -> "Upload videos"
        const dialogFileInput = page.locator('ytcp-uploads-dialog input[type="file"]').first();
        const selectFilesBtn = page
          .locator(
            'ytcp-uploads-dialog #select-files-button, #select-files-button, ytcp-uploads-file-picker ytcp-button'
          )
          .first();
        const alreadyOpen = await selectFilesBtn.isVisible().catch(() => false);

        if (!alreadyOpen) {
          emit("step", "DIALOG", "➕ កំពុងចុចប៊ូតុង + Create ➔ Upload videos លើ YouTube Studio...");
          const createBtn = page
            .locator(
              'button[aria-label="Create"], ytcp-button#create-icon, #create-icon, ytcp-button[aria-label*="Create" i], button[aria-label*="Create" i], ytcp-button:has-text("Create"), ytcp-button:has-text("បង្កើត")'
            )
            .first();
          await createBtn.waitFor({ state: "visible", timeout: 20000 });
          await createBtn.click().catch(() => createBtn.click({ force: true }));
          await humanPause(500, 900);

          const uploadMenuItem = page
            .locator(
              'tp-yt-paper-item:has-text("Upload videos"), tp-yt-paper-item:has-text("បង្ហោះវីដេអូ"), [role="menuitem"]:has-text("Upload videos"), tp-yt-paper-dialog ytcp-text-menu #text-item-0, tp-yt-iron-dropdown:not([aria-hidden="true"]) #text-item-0'
            )
            .first();
          await uploadMenuItem.waitFor({ state: "visible", timeout: 12000 });
          await uploadMenuItem.click().catch(() => uploadMenuItem.click({ force: true }));
          await humanPause(700, 1100);
        }

        // 3. Attach local .mp4 via direct CDP DOM.setFileInputFiles (no 50MB limit!)
        const hasDialogFileInput = await dialogFileInput
          .waitFor({ state: "attached", timeout: 20000 })
          .then(() => true)
          .catch(() => false);

        emit("step", "ATTACH", `📤 កំពុងបញ្ជូនឯកសារវីដេអូ (${fileSizeMb} MB) ចូល YouTube Studio...`);
        if (hasDialogFileInput) {
          await attachLocalFileViaCdp(page, videoFilePath, "ytcp-uploads-dialog");
        } else {
          await selectFilesBtn.waitFor({ state: "visible", timeout: 15000 });
          await attachLocalFileViaCdp(page, videoFilePath, "ytcp-uploads-dialog");
        }

        const titleBox = page
          .locator(
            'ytcp-uploads-dialog #title-textarea #textbox[contenteditable="true"], #title-textarea #textbox[contenteditable="true"], ytcp-video-title #textbox'
          )
          .first();
        await titleBox.waitFor({ state: "visible", timeout: 45000 });
        await humanPause(700, 1100);

        const cleanTitle = (item.title || "Untitled").trim().slice(0, 100);
        emit("step", "METADATA", `✍️ កំពុងបំពេញចំណងជើង៖ "${cleanTitle}"`);
        await titleBox.click();
        await page.keyboard.press("Control+A");
        await page.keyboard.press("Backspace");
        await sleep(200);
        await page.keyboard.insertText(cleanTitle);
        await humanPause(500, 850);

        if (item.description && item.description.trim()) {
          const descBox = page
            .locator(
              '#description-textarea #textbox[contenteditable="true"], ytcp-video-description #textbox'
            )
            .first();
          if (await descBox.isVisible().catch(() => false)) {
            await descBox.click();
            await page.keyboard.press("Control+A");
            await page.keyboard.press("Backspace");
            await sleep(200);
            await page.keyboard.insertText(item.description.trim().slice(0, 5000));
            emit("info", "METADATA", "📝 បានបំពេញពិពណ៌នា (Description) រួចរាល់");
            await humanPause(500, 850);
          }
        }

        let thumbnailSet = false;
        if (item.uploadCustomThumbnail === true) {
          let thumbFileToUse: string | null = null;
          if (item.thumbnailDataUrl) {
            const match = item.thumbnailDataUrl.match(
              /^data:image\/(jpeg|jpg|png);base64,(.+)$/
            );
            if (match) {
              fs.mkdirSync(THUMBNAILS_DIR, { recursive: true });
              const ext = match[1] === "png" ? "png" : "jpg";
              tempThumbPath = path.join(
                THUMBNAILS_DIR,
                `_studio_tmp_${Date.now()}_${idx}.${ext}`
              );
              fs.writeFileSync(tempThumbPath, Buffer.from(match[2], "base64"));
              thumbFileToUse = tempThumbPath;
            }
          } else {
            const savedThumb = path.join(
              THUMBNAILS_DIR,
              `${item.id.replace(/[^a-zA-Z0-9._-]/g, "_")}.jpg`
            );
            if (fs.existsSync(savedThumb)) {
              thumbFileToUse = savedThumb;
            }
          }

          if (thumbFileToUse) {
            const thumbInput = page
              .locator(
                'ytcp-video-thumbnail-editor input[type="file"], #still-picker input[type="file"], input#file-loader'
              )
              .first();
            const hasThumbInput = await thumbInput
              .waitFor({ state: "attached", timeout: 6000 })
              .then(() => true)
              .catch(() => false);
            if (hasThumbInput) {
              await attachLocalFileViaCdp(page, thumbFileToUse, "ytcp-video-thumbnail-editor").catch(
                async () => {
                  await thumbInput.setInputFiles(thumbFileToUse!);
                }
              );
              thumbnailSet = true;
              emit("info", "METADATA", "🖼️ បានបញ្ជូន Custom Thumbnail ជោគជ័យ");
              await humanPause(700, 1100);
            }
          }
        }

        // Optional Algorithm Booster #1: Auto-Assign Playlist (Session Time Booster!)
        if (item.playlistName && item.playlistName.trim()) {
          const wantedPlaylist = item.playlistName.trim();
          try {
            const plTrigger = page
              .locator("ytcp-video-metadata-playlists .dropdown-trigger, ytcp-video-metadata-playlists ytcp-text-dropdown-trigger")
              .first();
            if (await plTrigger.isVisible().catch(() => false)) {
              await plTrigger.scrollIntoViewIfNeeded();
              await plTrigger.click();
              await humanPause(700, 1100);
              const matchedPl = await page
                .evaluate((targetName: string) => {
                  const lower = targetName.toLowerCase();
                  const items = Array.from(
                    document.querySelectorAll("ytcp-checkbox-group ytcp-ve, ytcp-playlist-dialog li, tp-yt-paper-dialog ytcp-checkbox-lit")
                  );
                  for (const el of items) {
                    const txt = (el.textContent || "").trim().toLowerCase();
                    if (txt && txt.includes(lower)) {
                      const cb = el.querySelector('input[type="checkbox"], #checkbox') || el;
                      (cb as HTMLElement).click();
                      return (el.textContent || "").trim();
                    }
                  }
                  return null;
                }, wantedPlaylist)
                .catch(() => null);

              const plDoneBtn = page
                .locator("ytcp-playlist-dialog .done-button button, ytcp-playlist-dialog ytcp-button.done-button")
                .first();
              if (await plDoneBtn.isVisible().catch(() => false)) {
                await plDoneBtn.click().catch(() => plDoneBtn.click({ force: true }));
              } else {
                await page.keyboard.press("Escape").catch(() => {});
              }
              await humanPause(400, 650);
              if (matchedPl) {
                emit("info", "METADATA", `📂 បានបញ្ចូលវីដេអូទៅក្នុង Playlist "${matchedPl}"!`);
              } else {
                emit("warn", "METADATA", `⚠️ រកមិនឃើញ Playlist ឈ្មោះ "${wantedPlaylist}" ក្នុងឆានែលនេះទេ (សូមបង្កើត Playlist ឈ្មោះនេះជាមុនសិន)។`);
              }
            }
          } catch {
            // non-fatal booster
          }
        }

        const kidsRadioName = item.madeForKids
          ? "VIDEO_MADE_FOR_KIDS_MFK"
          : "VIDEO_MADE_FOR_KIDS_NOT_MFK";
        const kidsRadio = page
          .locator(`tp-yt-paper-radio-button[name="${kidsRadioName}"]`)
          .first();
        await kidsRadio.scrollIntoViewIfNeeded();
        await kidsRadio.click().catch(() => kidsRadio.click({ force: true }));
        await humanPause(450, 750);

        const cleanedTags = (item.tags || [])
          .map((t) => t.trim())
          .filter(Boolean);
        if (cleanedTags.length > 0) {
          const toggleMoreBtn = page.locator("#toggle-button").first();
          if (await toggleMoreBtn.isVisible().catch(() => false)) {
            await toggleMoreBtn.scrollIntoViewIfNeeded();
            await toggleMoreBtn.click();
            await humanPause(450, 750);
          }
          const tagsInput = page
            .locator("#tags-container input#text-input, ytcp-form-input-container#tags-container input")
            .first();
          if (await tagsInput.isVisible().catch(() => false)) {
            await tagsInput.scrollIntoViewIfNeeded();
            await tagsInput.click();
            let charBudget = 0;
            let addedTags = 0;
            for (const tag of cleanedTags) {
              if (charBudget + tag.length + 1 > 480) break;
              await page.keyboard.insertText(tag);
              await page.keyboard.press("Enter");
              charBudget += tag.length + 1;
              addedTags += 1;
              await sleep(120);
            }
            emit("info", "METADATA", `🏷️ បានបញ្ចូល Tags ${addedTags} រួចរាល់`);
            await humanPause(450, 750);
          }
        }

        const { youtubeVideoId, youtubeUrl } = await extractUploadedVideoLink(page);
        if (youtubeUrl) {
          emit("info", "UPLOAD", `🔗 YouTube បង្កើត Video Link ថ្មី៖ ${youtubeUrl}`);
        }

        const visibilityMarker = page
          .locator(
            'tp-yt-paper-radio-button[name="PRIVATE"], tp-yt-paper-radio-button[name="PUBLIC"], #schedule-radio-button'
          )
          .first();

        let importedEndScreen = false;
        for (let step = 0; step < 5; step++) {
          if (await visibilityMarker.isVisible().catch(() => false)) {
            break;
          }

          // Optional Algorithm Booster #2: Auto-Import End Screen on Video Elements step!
          if (item.autoImportEndScreen && !importedEndScreen) {
            try {
              const importEndBtn = page
                .locator('#import-from-video-button button, ytcp-button#import-from-video-button, button:has-text("Import from video")')
                .first();
              if (await importEndBtn.isVisible().catch(() => false)) {
                const isBtnDisabled = await importEndBtn
                  .evaluate((el) => el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true")
                  .catch(() => true);
                if (!isBtnDisabled) {
                  await importEndBtn.click().catch(() => {});
                  await humanPause(900, 1400);
                  const firstPrevVid = page
                    .locator("ytcp-video-pick-dialog-contents ytcp-entity-card, ytcp-video-pick-dialog-contents .video-card")
                    .first();
                  if (await firstPrevVid.isVisible().catch(() => false)) {
                    await firstPrevVid.click().catch(() => {});
                    await humanPause(800, 1200);
                    const saveEndBtn = page
                      .locator("#save-button button, ytcp-button#save-button")
                      .first();
                    if (await saveEndBtn.isVisible().catch(() => false)) {
                      await saveEndBtn.click().catch(() => {});
                      await humanPause(900, 1300);
                      importedEndScreen = true;
                      emit("info", "WIZARD", "🔁 បានភ្ជាប់ Auto End Screen (ទាញពីវីដេអូមុន) ជោគជ័យ!");
                    }
                  } else {
                    await page.keyboard.press("Escape").catch(() => {});
                  }
                }
              }
            } catch {
              // non-fatal booster
            }
          }

          const nextBtn = page.locator("#next-button button, #next-button").first();
          await nextBtn.waitFor({ state: "visible", timeout: 12000 });
          const isDisabled = await nextBtn
            .evaluate((el) => {
              const host = el.closest("#next-button") || el;
              return (
                el.hasAttribute("disabled") ||
                el.getAttribute("aria-disabled") === "true" ||
                host.hasAttribute("disabled") ||
                host.getAttribute("aria-disabled") === "true"
              );
            })
            .catch(() => false);
          if (isDisabled) {
            emit(
              "warn",
              "WIZARD",
              `⚠️ ប៊ូតុង Next ត្រូវបានចាក់សោរនៅជំហានទី ${step + 1} (អាចជាផ្ទាំង Monetization ឬ Checks)`
            );
            break;
          }
          await nextBtn.click().catch(() => nextBtn.click({ force: true }));
          await humanPause(650, 1050);
        }

        const reachedVisibility = await visibilityMarker
          .waitFor({ state: "visible", timeout: 10000 })
          .then(() => true)
          .catch(() => false);

        if (reachedVisibility) {
          if (hasSchedule && scheduleDate) {
            emit("step", "VISIBILITY", `🕒 កំពុងកំណត់ម៉ោង Schedule៖ ${scheduleDate.toLocaleString()}`);
            const scheduleRadio = page
              .locator("#schedule-radio-button, #second-container-expand-button")
              .first();
            await scheduleRadio.scrollIntoViewIfNeeded();
            await scheduleRadio.click().catch(() => scheduleRadio.click({ force: true }));
            await humanPause(550, 900);

            const dateTrigger = page.locator("#datepicker-trigger").first();
            if (await dateTrigger.isVisible().catch(() => false)) {
              const sampleDateText = (await dateTrigger.textContent().catch(() => "")) || "";
              const formattedDate = formatDateMatchingSample(scheduleDate, sampleDateText);
              await dateTrigger.click();
              await humanPause(350, 600);

              const dateInput = page
                .locator("ytcp-date-picker input, tp-yt-paper-dialog ytcp-date-picker input")
                .first();
              if (await dateInput.isVisible().catch(() => false)) {
                await dateInput.click();
                await page.keyboard.press("Control+A");
                await page.keyboard.press("Backspace");
                await page.keyboard.insertText(formattedDate);
                await page.keyboard.press("Enter");
                await humanPause(400, 700);
              }
            }

            const timeInput = page
              .locator(
                "#time-of-day-trigger input, ytcp-form-input-container#time-of-day-container input"
              )
              .first();
            if (await timeInput.isVisible().catch(() => false)) {
              const sampleTimeText = (await timeInput.inputValue().catch(() => "")) || "";
              const formattedTime = formatTimeMatchingSample(scheduleDate, sampleTimeText);
              await timeInput.click();
              await page.keyboard.press("Control+A");
              await page.keyboard.press("Backspace");
              await page.keyboard.insertText(formattedTime);
              await page.keyboard.press("Enter");
              await humanPause(450, 750);
            }
          } else {
            const targetPrivacy = (item.privacyStatus || "private").toUpperCase();
            emit("step", "VISIBILITY", `🔐 កំពុងកំណត់ស្ថានភាពវីដេអូ៖ ${targetPrivacy}`);
            const privacyRadio = page
              .locator(`tp-yt-paper-radio-button[name="${targetPrivacy}"]`)
              .first();
            await privacyRadio.scrollIntoViewIfNeeded();
            await privacyRadio.click().catch(() => privacyRadio.click({ force: true }));
            await humanPause(500, 850);
          }
        }

        // Wait for 100% upload transfer when auto-publishing or auto-deleting temp file
        const mustWaitTransfer = !pauseBeforePublish || item.deleteFileAfterUpload === true;
        if (mustWaitTransfer) {
          emit("step", "TRANSFER", "⏳ កំពុងរង់ចាំ YouTube Studio ទទួល File ដល់ 100%...");
        }
        const uploadTransfer = mustWaitTransfer
          ? await waitForFileUploadTransferDone(page, 900000, (lbl) => {
            emit("info", "TRANSFER", `📡 YouTube Studio៖ ${lbl}`);
          })
          : { transferCompleted: false, lastLabel: "uploading_in_chrome", errorMessage: null };

        if (uploadTransfer.errorMessage) {
          throw new Error(uploadTransfer.errorMessage);
        }
        if (mustWaitTransfer && !uploadTransfer.transferCompleted) {
          throw new Error(
            `ការ Upload មិនទាន់បញ្ជាក់ 100% ទេ (${uploadTransfer.lastLabel || "Unknown status"}) — មិនលុប File និងមិនចុច Save ទេ!`
          );
        }
        if (mustWaitTransfer) {
          emit(
            "success",
            "TRANSFER",
            `✅ YouTube Studio បញ្ជាក់ Upload ដល់ 100% ហើយ (${uploadTransfer.lastLabel || "Upload complete"})`
          );
        }

        if (pauseBeforePublish || !reachedVisibility) {
          if (!launchedSilentChrome) {
            await page.bringToFront();
          }
          const deletedTempFile =
            item.deleteFileAfterUpload === true && uploadTransfer.transferCompleted
              ? safelyCleanupTempVideoFile(videoFilePath)
              : false;
          if (deletedTempFile) {
            emit("success", "CLEANUP", `🧹 បានលុបឯកសារ Export បណ្ដោះអាសន្ន ${item.filename} ចេញពី Drive PC ស្អាត!`);
          }
          recordProfileUploadTelemetry(status.profileId, {
            title: cleanTitle,
            filename: item.filename,
            youtubeVideoId,
            publishAt: item.publishAt || null,
            usedIp: usedIpForTelemetry,
          });
          emit(
            "warn",
            "REVIEW",
            "✋ បានឈប់លើផ្ទាំងចុងក្រោយក្នុង Chrome ដើម្បីបងពិនិត្យ និងចុច Save/Publish ផ្ទាល់!"
          );
          results.push({
            localId: item.id,
            title: cleanTitle,
            youtubeVideoId,
            youtubeUrl,
            status: "ready_for_review",
            publishAt: item.publishAt || null,
            thumbnailSet,
            deletedTempFile,
            note: !reachedVisibility
              ? "Chrome បានឈប់នៅជំហានកណ្ដាល (ឧ. Monetization/Checks) — សូមទុកផ្ទាំង Chrome បើករហូតដល់ Upload 100% រួចចុច Publish!"
              : "⏳ Chrome បានបំពេញព័ត៌មានគ្រប់អស់ហើយ និងកំពុង Upload — សូមទុកផ្ទាំង Chrome បើករហូតដល់ Upload 100% រួចចុច Save/Publish (កុំទាន់បិទផ្ទាំង Chrome មុន 100% នាំឱ្យដាច់ Upload)!",
          });
          break;
        }

        emit("step", "SAVE", "💾 កំពុងចុច Save / Publish / Schedule លើ YouTube Studio...");
        const doneBtn = page.locator("#done-button button, #done-button").first();
        await doneBtn.waitFor({ state: "visible", timeout: 15000 });
        await doneBtn.click().catch(() => doneBtn.click({ force: true }));
        await humanPause(1200, 2000);

        // Verify YouTube Studio did not show a validation error on Save
        const postSaveErr = await readYouTubeStudioError(page);
        if (postSaveErr) {
          throw new Error(`YouTube Studio បដិសេធពេល Save៖ ${postSaveErr}`);
        }

        const shareCloseBtn = page
          .locator(
            "ytcp-video-share-dialog #close-button, ytcp-uploads-still-processing-dialog #close-button"
          )
          .first();
        const sawConfirmation = await shareCloseBtn
          .waitFor({ state: "visible", timeout: 25000 })
          .then(() => true)
          .catch(() => false);
        if (sawConfirmation) {
          await humanPause(600, 1000);
          await shareCloseBtn.click().catch(() => { });
        }
        emit(
          "success",
          "SAVE",
          `✅ រក្សាទុកវីដេអូលើ YouTube ជោគជ័យ!${youtubeUrl ? ` (${youtubeUrl})` : ""}`
        );

        // Optional Algorithm Booster #3: Auto Pinned Comment for Public videos!
        if (
          !hasSchedule &&
          item.privacyStatus === "public" &&
          item.pinnedCommentText &&
          item.pinnedCommentText.trim() &&
          youtubeVideoId &&
          browser
        ) {
          let watchPage: Page | null = null;
          try {
            const ctx = browser.contexts()[0];
            if (ctx) {
              emit("info", "BOOST", "💬 កំពុងបង្ហោះ និង Pin Comment ជំរុញ Engagement...");
              watchPage = await ctx.newPage();
              await watchPage.goto(`https://www.youtube.com/watch?v=${youtubeVideoId}`, {
                waitUntil: "domcontentloaded",
                timeout: 25000,
              });
              await humanPause(2000, 3000);
              await watchPage.evaluate(() => window.scrollBy(0, 520));
              await humanPause(1500, 2200);

              const placeholderBox = watchPage.locator("#simplebox-placeholder").first();
              if (await placeholderBox.isVisible().catch(() => false)) {
                await placeholderBox.click();
                await humanPause(500, 800);
                const editable = watchPage.locator("#contenteditable-root").first();
                await editable.waitFor({ state: "visible", timeout: 8000 });
                await editable.click();
                await watchPage.keyboard.insertText(item.pinnedCommentText.trim());
                await humanPause(500, 900);
                const submitBtn = watchPage.locator("#submit-button button, #submit-button").first();
                await submitBtn.click();
                await humanPause(2200, 3200);

                // Click 3-dot action menu on the newly posted top comment -> Pin
                const menuBtn = watchPage
                  .locator("ytd-comment-thread-renderer #action-menu button, ytd-comment-thread-renderer yt-icon-button#button")
                  .first();
                if (await menuBtn.isVisible().catch(() => false)) {
                  await menuBtn.click();
                  await humanPause(500, 800);
                  const pinOption = watchPage
                    .locator('tp-yt-paper-item:has-text("Pin"), ytd-menu-navigation-item-renderer:has-text("Pin")')
                    .first();
                  if (await pinOption.isVisible().catch(() => false)) {
                    await pinOption.click();
                    await humanPause(500, 800);
                    const confirmPinBtn = watchPage
                      .locator('yt-confirm-dialog-renderer #confirm-button button, tp-yt-paper-dialog button:has-text("Pin")')
                      .first();
                    if (await confirmPinBtn.isVisible().catch(() => false)) {
                      await confirmPinBtn.click();
                      await humanPause(800, 1200);
                    }
                  }
                }
                emit("success", "BOOST", "📌 បានបង្ហោះ និង Pin Comment លើវីដេអូជោគជ័យ!");
              }
            }
          } catch {
            emit("warn", "BOOST", "⚠️ មិនអាច Pin Comment ភ្លាមៗបានទេ (វីដេអូអាចកំពុង Process នៅលើ YouTube)។");
          } finally {
            if (watchPage) {
              await watchPage.close().catch(() => {});
            }
          }
        }

        let deletedTempFile = false;
        if (item.deleteFileAfterUpload === true) {
          if (uploadTransfer.transferCompleted) {
            deletedTempFile = safelyCleanupTempVideoFile(videoFilePath);
            if (deletedTempFile) {
              emit(
                "success",
                "CLEANUP",
                `🧹 បានលុបឯកសារ Export បណ្ដោះអាសន្ន "${item.filename}" (${fileSizeMb} MB) ចេញពី Drive PC ស្អាត!`
              );
            } else {
              emit(
                "warn",
                "CLEANUP",
                `⚠️ មិនអាចលុបឯកសារ "${item.filename}" បានទេ (ឬជាឯកសារប្រភពដើម)`
              );
            }
          }
        } else {
          emit("info", "CLEANUP", `💾 រក្សាទុកឯកសារ "${item.filename}" ក្នុង PC តាមការកំណត់`);
        }

        recordProfileUploadTelemetry(status.profileId, {
          title: cleanTitle,
          filename: item.filename,
          youtubeVideoId,
          publishAt: item.publishAt || null,
          usedIp: usedIpForTelemetry,
        });

        results.push({
          localId: item.id,
          title: cleanTitle,
          youtubeVideoId,
          youtubeUrl,
          status: hasSchedule
            ? "scheduled"
            : item.privacyStatus === "public"
              ? "published"
              : item.privacyStatus === "unlisted"
                ? "unlisted"
                : "draft",
          publishAt: item.publishAt || null,
          thumbnailSet,
          deletedTempFile,
        });

        if (idx < items.length - 1) {
          const waitSec = Math.round(
            (minDelayMs + Math.random() * Math.max(0, maxDelayMs - minDelayMs)) / 1000
          );
          emit(
            "info",
            "PACING",
            `⏱️ រង់ចាំធម្មជាតិ ${waitSec} វិនាទី មុនចាប់ផ្ដើមវីដេអូបន្ទាប់...`
          );
          await sleep(waitSec * 1000);
        }
      } catch (err: unknown) {
        const studioDomErr = await readYouTubeStudioError(page);
        const rawErr = err instanceof Error ? err.message : "Studio Browser upload failed";
        const combinedErr =
          studioDomErr && !rawErr.includes(studioDomErr)
            ? `${rawErr} | YouTube Studio: ${studioDomErr}`
            : rawErr;
        emit("error", "ERROR", `❌ បរាជ័យលើ "${item.title}"៖ ${combinedErr}`);
        emit("warn", "CLEANUP", `🛡️ មិនលុបឯកសារ "${item.filename}" ទេ ដោយសារមានកំហុស!`);
        errors.push({
          localId: item.id,
          title: item.title,
          error: combinedErr,
        });
      } finally {
        if (tempThumbPath && fs.existsSync(tempThumbPath)) {
          try {
            fs.unlinkSync(tempThumbPath);
          } catch {
            // ignore
          }
        }
        if (tempPulledRemoteVideoPath && fs.existsSync(tempPulledRemoteVideoPath)) {
          try {
            fs.unlinkSync(tempPulledRemoteVideoPath);
          } catch {
            // ignore
          }
        }
      }
    }
  } finally {
    if (launchedSilentChrome) {
      await closeSilentChromeOnPort(browser, activeProfile.port);
      emit(
        "success",
        "CHROME",
        "💤 បានបិទ Chrome Background ស្វ័យប្រវត្តិរួចរាល់ (សន្សំ RAM 0 MB នៅសល់!)"
      );
    }
    if (browser) {
      await browser.close().catch(() => { });
    }
  }

  if (errors.length === 0 && results.length > 0) {
    emit(
      "success",
      "FINISH",
      `🏁 FINISH! បានបង្ហោះជោគជ័យទាំងអស់ ${results.length}/${items.length} វីដេអូចូល "${resolvedChannelName || activeProfile.label
      }"!`
    );
  } else if (errors.length > 0) {
    emit(
      "error",
      "FINISH",
      `⚠️ ចប់ដោយមានបញ្ហា៖ ជោគជ័យ ${results.length}/${items.length}, បរាជ័យ ${errors.length} (សូមពិនិត្យបន្ទាត់ ❌ ខាងលើ)`
    );
  }

  return {
    results,
    errors,
    channelName: resolvedChannelName,
    profileLabel: activeProfile.label,
  };
}

export async function readStudioChannelAnalytics(
  profileId?: string,
  targetChannelId?: string
): Promise<PrivateStudioAnalyticsSnapshot> {
  const activeProfile = getStudioChromeProfile(profileId);
  const effectiveChannelId = targetChannelId || activeProfile.channelId;
  if (!effectiveChannelId) {
    throw new Error("សូម Login ឆានែល YouTube ក្នុង Chrome Profile ជាមុនសិន!");
  }

  const executable = findSystemBrowserExecutable();
  if (!executable) {
    throw new Error("រកមិនឃើញ Google Chrome ក្នុងម៉ាស៊ីននេះទេ។");
  }

  let launchedSilent = false;
  let browser: Browser | null = null;
  let analyticsPage: Page | null = null;

  try {
    const alive = await isCdpAliveOnPort(activeProfile.port);
    if (!alive) {
      await spawnSilentBackgroundChrome(executable, activeProfile, effectiveChannelId);
      launchedSilent = true;
      const deadline = Date.now() + 18000;
      while (Date.now() < deadline) {
        if (await isCdpAliveOnPort(activeProfile.port)) break;
        await sleep(350);
      }
      await sleep(800);
    }

    browser = await connectStudioCdpOnPort(activeProfile.port);
    const ctx = browser.contexts()[0];
    if (!ctx) throw new Error("មិនអាចភ្ជាប់ Chrome Context បានទេ។");

    analyticsPage = await ctx.newPage();
    await analyticsPage.goto(
      `https://studio.youtube.com/channel/${effectiveChannelId}/analytics/tab-reach_viewers/period-default`,
      { waitUntil: "domcontentloaded", timeout: 30000 }
    );
    await sleep(4500);

    const reachMetrics = await analyticsPage.evaluate(() => {
      const text = document.body?.innerText || "";
      const cards = Array.from(
        document.querySelectorAll("yta-key-metric-block, yta-metric-card, .metric-card, [role='tab']")
      ).map((el) => (el.textContent || "").replace(/\s+/g, " ").trim());
      return { text: text.slice(0, 12000), cards };
    });

    await analyticsPage.goto(
      `https://studio.youtube.com/channel/${effectiveChannelId}/analytics/tab-overview/period-default`,
      { waitUntil: "domcontentloaded", timeout: 30000 }
    );
    await sleep(3500);

    const overviewMetrics = await analyticsPage.evaluate(() => {
      const text = document.body?.innerText || "";
      const cards = Array.from(
        document.querySelectorAll("yta-key-metric-block, yta-metric-card, .metric-card, [role='tab']")
      ).map((el) => (el.textContent || "").replace(/\s+/g, " ").trim());
      return { text: text.slice(0, 12000), cards };
    });

    const allCards = [...reachMetrics.cards, ...overviewMetrics.cards];
    const findMetric = (patterns: RegExp[], valueRegex: RegExp): string | null => {
      for (const card of allCards) {
        if (patterns.some((p) => p.test(card))) {
          const m = card.match(valueRegex);
          if (m?.[0]) return m[0];
        }
      }
      const combined = `${reachMetrics.text}\n${overviewMetrics.text}`;
      for (const p of patterns) {
        const idx = combined.search(p);
        if (idx >= 0) {
          const slice = combined.slice(idx, idx + 120);
          const m = slice.match(valueRegex);
          if (m?.[0]) return m[0];
        }
      }
      return null;
    };

    const ctrPercent28d = findMetric(
      [/impressions\s*click-through\s*rate/i, /click-through\s*rate/i, /ctr/i],
      /\d+(?:\.\d+)?%/
    );
    const impressions28d = findMetric(
      [/impressions(?!\s*click)/i],
      /\b\d[\d.,]*\s*[KMB]?\b/i
    );
    const views28d = findMetric([/\bviews\b/i], /\b\d[\d.,]*\s*[KMB]?\b/i);
    const watchTimeHours28d = findMetric([/watch\s*time/i], /\b\d[\d.,]*\s*[KMB]?\b/i);
    const avgViewDuration28d = findMetric(
      [/average\s*view\s*duration/i],
      /\b\d+:\d{2}(?::\d{2})?\b/
    );

    const hasAny = Boolean(
      ctrPercent28d || impressions28d || views28d || watchTimeHours28d || avgViewDuration28d
    );

    return {
      channelId: effectiveChannelId,
      views28d,
      watchTimeHours28d,
      impressions28d,
      ctrPercent28d,
      avgViewDuration28d,
      subscribersDelta28d: null,
      fetchedAt: new Date().toISOString(),
      note: hasAny
        ? undefined
        : "ឆានែលថ្មីអាចមិនទាន់មានទិន្នន័យ 28 ថ្ងៃគ្រប់គ្រាន់លើ YouTube Studio Analytics ឬត្រូវ Login ឡើងវិញ។",
    };
  } finally {
    if (analyticsPage) {
      await analyticsPage.close().catch(() => {});
    }
    if (launchedSilent) {
      await closeSilentChromeOnPort(browser, activeProfile.port);
    } else if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

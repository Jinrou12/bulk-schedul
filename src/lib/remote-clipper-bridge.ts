import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import type { LocalVideoFile } from "@/app/api/pipeline/download/route";

const REMOTE_CACHE_PATH = path.join(process.cwd(), ".remote-clipper-server.json");
const CHUNK_SIZE = 4 * 1024 * 1024;
const ACTIVE_CLIP_MAX_AGE_MS = 45 * 60 * 1000;

type CachedRemoteServer = {
  host: string;
  updatedAt: string;
  dismissedClips?: string[];
  acceptedRemoteDownloads?: string[];
};

export type RemoteClipperState = {
  remoteHost: string;
  serverOnline: boolean;
  serverUrl: string;
  clips: LocalVideoFile[];
  staleClipsCount: number;
};

function getLocalIpv4Addresses(): string[] {
  const ips: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal && entry.address) {
        ips.push(entry.address);
      }
    }
  }
  return ips;
}

function readRemoteCache(): CachedRemoteServer | null {
  try {
    if (!fs.existsSync(REMOTE_CACHE_PATH)) return null;
    return JSON.parse(fs.readFileSync(REMOTE_CACHE_PATH, "utf-8")) as CachedRemoteServer;
  } catch {
    return null;
  }
}

function writeRemoteCache(patch: Partial<CachedRemoteServer>): void {
  try {
    const existing = readRemoteCache() || {
      host: "",
      updatedAt: new Date().toISOString(),
      dismissedClips: [],
      acceptedRemoteDownloads: [],
    };
    const merged: CachedRemoteServer = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(REMOTE_CACHE_PATH, JSON.stringify(merged, null, 2), "utf-8");
  } catch {
    // ignore cache write failure
  }
}

function readCachedHost(): string | null {
  if (process.env.REMOTE_SERVER_HOST?.trim()) {
    return process.env.REMOTE_SERVER_HOST.trim();
  }
  const raw = readRemoteCache();
  if (raw?.host && /^[0-9a-zA-Z.-]+$/.test(raw.host)) {
    return raw.host;
  }
  return null;
}

function getDismissedClipSet(): Set<string> {
  const raw = readRemoteCache();
  return new Set(Array.isArray(raw?.dismissedClips) ? raw.dismissedClips : []);
}

function getAcceptedRemoteDownloadSet(): Set<string> {
  const raw = readRemoteCache();
  return new Set(
    Array.isArray(raw?.acceptedRemoteDownloads) ? raw.acceptedRemoteDownloads : []
  );
}

export function acceptRemoteDownloadFilenames(filenames: string[]): void {
  const set = getAcceptedRemoteDownloadSet();
  for (const f of filenames) {
    if (f) set.add(path.basename(f));
  }
  writeRemoteCache({ acceptedRemoteDownloads: Array.from(set) });
}

export function removeAcceptedRemoteDownloadFilename(filename: string): void {
  const set = getAcceptedRemoteDownloadSet();
  set.delete(path.basename(filename));
  writeRemoteCache({ acceptedRemoteDownloads: Array.from(set) });
}

export function dismissRemoteClipFilenames(filenames: string[]): void {
  const set = getDismissedClipSet();
  for (const f of filenames) {
    if (f) set.add(path.basename(f));
  }
  writeRemoteCache({ dismissedClips: Array.from(set) });
}

export function unDismissRemoteClipFilename(filename: string): void {
  const set = getDismissedClipSet();
  set.delete(path.basename(filename));
  writeRemoteCache({ dismissedClips: Array.from(set) });
}

function normalizeRemoteDownloadFile(item: LocalVideoFile): LocalVideoFile {
  const savedThumbName = `${item.id.replace(/[^a-zA-Z0-9._-]/g, "_")}.jpg`;
  return {
    ...item,
    streamUrl: `/api/pipeline/media?source=downloads&file=${encodeURIComponent(
      item.filename
    )}`,
    thumbnailUrl: item.thumbnailUrl
      ? `/api/pipeline/media?source=thumbnails&file=${encodeURIComponent(
          savedThumbName
        )}`
      : undefined,
  };
}

function probeTcpPort(host: string, port: number, timeoutMs = 320): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

async function verifyCandidateIsClipperServer(host: string): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(`http://${host}:3005/api/pipeline/clipper`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data?.folderExists === true || data?.serverOnline === true) {
        return true;
      }
    }
  } catch {
    // fallback to direct :5000 check
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch(`http://${host}:5000/`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) return true;
  } catch {
    // not online
  }

  return false;
}

function collectArpNeighborIps(localSet: Set<string>): string[] {
  const found: string[] = [];
  try {
    const out = execFileSync("arp", ["-a"], {
      timeout: 1500,
      windowsHide: true,
      encoding: "utf-8",
    });
    const matches = out.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) || [];
    for (const ip of matches) {
      if (
        localSet.has(ip) ||
        ip.startsWith("127.") ||
        ip.startsWith("224.") ||
        ip.startsWith("239.") ||
        ip.endsWith(".255") ||
        ip === "255.255.255.255"
      ) {
        continue;
      }
      if (!found.includes(ip)) found.push(ip);
    }
  } catch {
    // ignore arp failure
  }
  return found;
}

let activeDiscoveryPromise: Promise<string | null> | null = null;

export async function discoverRemoteStudioServerHost(
  forceRescan = false
): Promise<string | null> {
  const localIps = getLocalIpv4Addresses();
  const localSet = new Set<string>(["127.0.0.1", "localhost", ...localIps]);

  if (!forceRescan) {
    const cached = readCachedHost();
    if (cached && !localSet.has(cached)) {
      if (await verifyCandidateIsClipperServer(cached)) {
        return cached;
      }
    }
  }

  if (activeDiscoveryPromise) {
    return activeDiscoveryPromise;
  }

  activeDiscoveryPromise = (async () => {
    const arpCandidates = collectArpNeighborIps(localSet);
    const arpOpen: string[] = [];
    await Promise.all(
      arpCandidates.map(async (ip) => {
        const [p5000, p3005] = await Promise.all([
          probeTcpPort(ip, 5000, 300),
          probeTcpPort(ip, 3005, 300),
        ]);
        if (p5000 || p3005) arpOpen.push(ip);
      })
    );

    for (const ip of arpOpen) {
      if (await verifyCandidateIsClipperServer(ip)) {
        writeRemoteCache({ host: ip });
        return ip;
      }
    }

    for (const myIp of localIps) {
      const m = myIp.match(/^(\d+\.\d+\.\d+)\.\d+$/);
      if (!m) continue;
      const prefix = m[1];
      const allHosts: string[] = [];
      for (let i = 1; i <= 254; i++) {
        const ip = `${prefix}.${i}`;
        if (!localSet.has(ip) && !arpCandidates.includes(ip)) {
          allHosts.push(ip);
        }
      }

      const batchSize = 64;
      for (let idx = 0; idx < allHosts.length; idx += batchSize) {
        const batch = allHosts.slice(idx, idx + batchSize);
        const hits: string[] = [];
        await Promise.all(
          batch.map(async (ip) => {
            const ok =
              (await probeTcpPort(ip, 5000, 260)) ||
              (await probeTcpPort(ip, 3005, 260));
            if (ok) hits.push(ip);
          })
        );
        for (const hit of hits) {
          if (await verifyCandidateIsClipperServer(hit)) {
            writeRemoteCache({ host: hit });
            return hit;
          }
        }
      }
    }

    return null;
  })();

  try {
    return await activeDiscoveryPromise;
  } finally {
    activeDiscoveryPromise = null;
  }
}

export async function fetchAcceptedRemoteDownloads(): Promise<LocalVideoFile[]> {
  const accepted = getAcceptedRemoteDownloadSet();
  if (accepted.size === 0) return [];

  const host = await discoverRemoteStudioServerHost(false);
  if (!host) return [];

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(`http://${host}:3005/api/pipeline/download`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = await res.json();
    const files: LocalVideoFile[] = Array.isArray(data?.files) ? data.files : [];
    return files
      .filter((f) => accepted.has(f.filename))
      .map(normalizeRemoteDownloadFile);
  } catch {
    return [];
  }
}

export async function delegateDownloadUrlsToRemoteServer(urls: string[]): Promise<{
  downloaded: string[];
  errors: Array<{ url: string; error: string }>;
  remoteFiles: LocalVideoFile[];
} | null> {
  const host = await discoverRemoteStudioServerHost(false);
  if (!host) return null;

  // Snapshot existing remote files before downloading so we only surface videos from THIS action
  const beforeMap = new Map<string, string>();
  try {
    const preRes = await fetch(`http://${host}:3005/api/pipeline/download`);
    if (preRes.ok) {
      const preData = await preRes.json();
      for (const f of (preData?.files || []) as LocalVideoFile[]) {
        beforeMap.set(f.filename, f.createdAt);
      }
    }
  } catch {
    // ignore
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 240_000);
  const res = await fetch(`http://${host}:3005/api/pipeline/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "download_url", urls }),
    signal: ctrl.signal,
  });
  clearTimeout(timer);

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || "PC Server download failed");
  }

  // Extract any numeric video IDs (e.g. TikTok/YouTube/FB IDs) from requested URLs so re-downloading an already-cached video still shows up!
  const urlIds: string[] = [];
  for (const u of urls) {
    const idMatches = u.match(/[0-9a-zA-Z_-]{8,}/g) || [];
    for (const token of idMatches) {
      if (/\d{6,}/.test(token)) urlIds.push(token);
    }
  }

  const afterFiles: LocalVideoFile[] = Array.isArray(data?.files) ? data.files : [];
  const newlyAccepted: string[] = [];
  for (const f of afterFiles) {
    const prevCreated = beforeMap.get(f.filename);
    const isNewOrUpdated = !prevCreated || prevCreated !== f.createdAt;
    const matchesRequestedUrlId = urlIds.some((id) => f.filename.includes(id));
    if (isNewOrUpdated || matchesRequestedUrlId) {
      newlyAccepted.push(f.filename);
    }
  }

  // Fallback if URL had no numeric ID (e.g. short redirect link like vt.tiktok.com/...) and hit an existing cached file: accept the newest non-final file
  if (
    newlyAccepted.length === 0 &&
    Array.isArray(data?.downloaded) &&
    data.downloaded.length > 0 &&
    afterFiles.length > 0
  ) {
    const candidate =
      afterFiles.find(
        (f) => !f.filename.startsWith("final_") && !f.filename.startsWith("dharma_16x9_")
      ) || afterFiles[0];
    if (candidate) newlyAccepted.push(candidate.filename);
  }

  if (newlyAccepted.length > 0) {
    acceptRemoteDownloadFilenames(newlyAccepted);
  }

  const acceptedSet = getAcceptedRemoteDownloadSet();
  const visibleRemote = afterFiles
    .filter((f) => acceptedSet.has(f.filename))
    .map(normalizeRemoteDownloadFile);

  return {
    downloaded: Array.isArray(data?.downloaded) ? data.downloaded : [],
    errors: Array.isArray(data?.errors) ? data.errors : [],
    remoteFiles: visibleRemote,
  };
}

export async function forwardDownloadActionToRemoteServer(
  payload: Record<string, unknown>
): Promise<{
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
} | null> {
  const host = await discoverRemoteStudioServerHost(false);
  if (!host) return null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 320_000);
  const res = await fetch(`http://${host}:3005/api/pipeline/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: ctrl.signal,
  });
  clearTimeout(timer);

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;

  if (res.ok) {
    const created = data?.createdItem as LocalVideoFile | undefined;
    if (created?.filename) {
      acceptRemoteDownloadFilenames([created.filename]);
      data.createdItem = normalizeRemoteDownloadFile(created);
    }
    if (payload.action === "delete" && typeof payload.filename === "string") {
      removeAcceptedRemoteDownloadFilename(payload.filename);
    }
  }

  return { ok: res.ok, status: res.status, data };
}

export async function fetchRemoteClipperState(
  autoStart: boolean,
  includeOld = false
): Promise<RemoteClipperState | null> {
  const host = await discoverRemoteStudioServerHost(false);
  if (!host) return null;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), autoStart ? 14000 : 4000);
    const qs = new URLSearchParams();
    if (autoStart) qs.set("autostart", "1");
    if (includeOld) qs.set("includeOld", "1");
    const queryStr = qs.toString() ? `?${qs.toString()}` : "";

    const res = await fetch(`http://${host}:3005/api/pipeline/clipper${queryStr}`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      let serverOnline = Boolean(data?.serverOnline);

      if (!serverOnline && autoStart && data?.folderExists) {
        try {
          const postRes = await fetch(`http://${host}:3005/api/pipeline/clipper`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "start_server" }),
          });
          if (postRes.ok) {
            const postData = await postRes.json();
            serverOnline = Boolean(postData?.serverOnline);
          }
        } catch {
          // ignore
        }
      }

      const dismissed = getDismissedClipSet();
      const now = Date.now();
      const rawClips: LocalVideoFile[] = Array.isArray(data?.clips) ? data.clips : [];

      let staleClipsCount = 0;
      const activeClips: LocalVideoFile[] = [];

      for (const c of rawClips) {
        if (c.source === "clipper_root") continue;
        if (dismissed.has(c.filename)) continue;

        const mtimeMs = new Date(c.createdAt).getTime();
        const isFresh =
          !isNaN(mtimeMs) && now - mtimeMs <= ACTIVE_CLIP_MAX_AGE_MS;

        if (includeOld || isFresh) {
          activeClips.push({
            ...c,
            streamUrl: `/api/pipeline/media?source=${encodeURIComponent(
              c.source
            )}&file=${encodeURIComponent(c.filename)}`,
          });
        } else {
          staleClipsCount += 1;
        }
      }

      return {
        remoteHost: host,
        serverOnline,
        serverUrl: `http://${host}:5000`,
        clips: activeClips,
        staleClipsCount,
      };
    }
  } catch {
    // Fallback if only port 5000 is running on the remote server
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`http://${host}:5000/`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      return {
        remoteHost: host,
        serverOnline: true,
        serverUrl: `http://${host}:5000`,
        clips: [],
        staleClipsCount: 0,
      };
    }
  } catch {
    // unreachable
  }

  return null;
}

export async function clearRemoteClipperClips(
  filename?: string
): Promise<{ removedCount: number; remoteDeleted: boolean }> {
  const host = await discoverRemoteStudioServerHost(false);
  if (!host) return { removedCount: 0, remoteDeleted: false };

  let toDismiss: string[] = filename ? [path.basename(filename)] : [];

  try {
    const listRes = await fetch(`http://${host}:3005/api/pipeline/clipper?includeOld=1`);
    if (listRes.ok) {
      const listData = await listRes.json();
      const rawClips: LocalVideoFile[] = Array.isArray(listData?.clips)
        ? listData.clips
        : [];
      if (!filename) {
        toDismiss = rawClips
          .filter((c) => c.source === "clipper")
          .map((c) => c.filename);
      }
    }
  } catch {
    // ignore
  }

  if (toDismiss.length > 0) {
    dismissRemoteClipFilenames(toDismiss);
  }

  let remoteDeleted = false;
  try {
    const delRes = await fetch(`http://${host}:3005/api/pipeline/clipper`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        filename
          ? { action: "delete_clip", filename: path.basename(filename) }
          : { action: "clear_clips" }
      ),
    });
    if (delRes.ok) {
      remoteDeleted = true;
    }
  } catch {
    // ignore if PC Server is running older commit
  }

  return { removedCount: toDismiss.length, remoteDeleted };
}

export async function proxyRemoteClipperMedia(
  source: string,
  filename: string,
  rangeHeader: string | null
): Promise<Response | null> {
  const host = await discoverRemoteStudioServerHost(false);
  if (!host) return null;

  const url = `http://${host}:3005/api/pipeline/media?source=${encodeURIComponent(
    source
  )}&file=${encodeURIComponent(filename)}`;

  const headers: Record<string, string> = {};
  if (rangeHeader) {
    headers["range"] = rangeHeader;
  }

  const upstream = await fetch(url, { headers });
  if (!upstream.ok && upstream.status !== 206) {
    return null;
  }

  const outHeaders = new Headers();
  for (const key of [
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
  ]) {
    const val = upstream.headers.get(key);
    if (val) outHeaders.set(key, val);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}

export async function downloadRemoteMediaToTempFile(
  source: string,
  filename: string,
  destDir: string
): Promise<string | null> {
  const host = await discoverRemoteStudioServerHost(false);
  if (!host) return null;

  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const safeName = path.basename(filename);
  const tempPath = path.join(destDir, `_remote_tmp_${Date.now()}_${safeName}`);
  const baseUrl = `http://${host}:3005/api/pipeline/media?source=${encodeURIComponent(
    source
  )}&file=${encodeURIComponent(safeName)}`;

  const fd = fs.openSync(tempPath, "w");
  try {
    let start = 0;
    let totalSize = Infinity;

    while (start < totalSize) {
      const end = start + CHUNK_SIZE - 1;
      const res = await fetch(baseUrl, {
        headers: { Range: `bytes=${start}-${end}` },
      });

      if (!res.ok && res.status !== 206) {
        throw new Error(`HTTP ${res.status} fetching remote clip`);
      }

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) break;
      fs.writeSync(fd, buf);

      if (res.status === 200) {
        break;
      }

      const contentRange = res.headers.get("content-range") || "";
      const m = contentRange.match(/bytes\s+\d+-(\d+)\/(\d+)/i);
      if (m) {
        const chunkEnd = parseInt(m[1], 10);
        totalSize = parseInt(m[2], 10);
        start = chunkEnd + 1;
      } else {
        break;
      }
    }

    fs.closeSync(fd);
    return tempPath;
  } catch {
    try {
      fs.closeSync(fd);
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // ignore
    }
    return null;
  }
}

export async function forwardVideoToRemoteClipper(
  localFilePath: string | null,
  filename: string
): Promise<{
  remoteHost: string;
  clipperStreamPath: string;
  message: string;
} | null> {
  const host = await discoverRemoteStudioServerHost(false);
  if (!host) return null;

  const safeName = path.basename(filename);
  unDismissRemoteClipFilename(safeName);

  // Only upload over Wi-Fi if the file was imported locally on this PC; if downloaded via PC Server yt-dlp, it is ALREADY on the PC Server!
  if (localFilePath && fs.existsSync(localFilePath)) {
    const fileBuf = fs.readFileSync(localFilePath);
    const form = new FormData();
    form.append("files", new Blob([fileBuf], { type: "video/mp4" }), safeName);

    const uploadRes = await fetch(`http://${host}:3005/api/pipeline/download`, {
      method: "POST",
      body: form,
    });
    if (!uploadRes.ok) {
      throw new Error(`Failed uploading video to PC Server (${host})`);
    }
  }

  const sendRes = await fetch(`http://${host}:3005/api/pipeline/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "send_to_clipper",
      filename: safeName,
    }),
  });
  const sendData = await sendRes.json();
  if (!sendRes.ok) {
    throw new Error(sendData?.error || "PC Server failed to stage video in Clipper Pro");
  }

  return {
    remoteHost: host,
    clipperStreamPath:
      sendData?.clipperStreamPath || `/output_clips/${encodeURIComponent(safeName)}`,
    message: `បានបញ្ជូន "${safeName}" ទៅកាន់ Clipper Pro លើ PC Server (${host}) រួចរាល់!`,
  };
}

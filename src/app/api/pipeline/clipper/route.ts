import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync, spawn } from "child_process";
import { LocalVideoFile } from "@/app/api/pipeline/download/route";
import {
  clearRemoteClipperClips,
  fetchRemoteClipperState,
} from "@/lib/remote-clipper-bridge";

export const dynamic = "force-dynamic";

const CLIPPER_PROJECT_DIR = process.env.CLIPPER_PROJECT_DIR
  ? path.resolve(process.env.CLIPPER_PROJECT_DIR)
  : path.resolve(process.cwd(), "..", "Vdo to clip multi");
const CLIPPER_OUTPUT_DIR = path.join(CLIPPER_PROJECT_DIR, "output_clips");
const LAN_LAUNCHER_SCRIPT = path.join(process.cwd(), "scripts", "run_clipper_lan.py");

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getServerLanIps(): string[] {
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

let cachedPythonCmd: string | null = null;

function resolvePythonExecutable(): string | null {
  if (cachedPythonCmd) return cachedPythonCmd;

  const candidates: string[] = [];
  if (process.env.PYTHON_BIN) {
    candidates.push(process.env.PYTHON_BIN);
  }

  const localAppData = process.env.LOCALAPPDATA || "";
  const userProfile = process.env.USERPROFILE || "";
  for (const base of [
    path.join(localAppData, "Programs", "Python"),
    path.join(localAppData, "Python"),
    path.join(userProfile, "AppData", "Local", "Programs", "Python"),
    "C:\\Python314",
    "C:\\Python313",
    "C:\\Python312",
    "C:\\Python311",
  ]) {
    if (base && fs.existsSync(base)) {
      const directExe = path.join(base, "python.exe");
      if (fs.existsSync(directExe)) candidates.push(directExe);
      try {
        for (const sub of fs.readdirSync(base)) {
          const subExe = path.join(base, sub, "python.exe");
          if (fs.existsSync(subExe)) candidates.push(subExe);
        }
      } catch {
        // ignore
      }
    }
  }

  candidates.push("python", "py");

  for (const cmd of candidates) {
    try {
      const out = execFileSync(cmd, ["--version"], {
        timeout: 3000,
        windowsHide: true,
        encoding: "utf-8",
      });
      if (/python\s+\d+\.\d+/i.test(out)) {
        cachedPythonCmd = cmd;
        return cmd;
      }
    } catch {
      // try next candidate
    }
  }

  return null;
}

async function checkClipperServerOnline(): Promise<boolean> {
  for (const probeUrl of [
    "http://127.0.0.1:5000/",
    "http://127.0.0.1:5000/api/health",
    "http://127.0.0.1:5000/api/status",
  ]) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const res = await fetch(probeUrl, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) return true;
    } catch {
      // continue checking fallback probe endpoints
    }
  }
  return false;
}

let clipperStartupPromise: Promise<boolean> | null = null;

async function startClipperServerAndWait(
  timeoutMs = 15000,
  intervalMs = 400
): Promise<boolean> {
  if (await checkClipperServerOnline()) {
    return true;
  }

  if (!fs.existsSync(path.join(CLIPPER_PROJECT_DIR, "api.py"))) {
    return false;
  }

  if (clipperStartupPromise) {
    return clipperStartupPromise;
  }

  clipperStartupPromise = (async () => {
    const pythonCmd = resolvePythonExecutable();
    if (!pythonCmd) {
      return false;
    }

    let spawnFailed = false;
    let exitedEarly = false;

    const launchArgs = fs.existsSync(LAN_LAUNCHER_SCRIPT)
      ? [LAN_LAUNCHER_SCRIPT, "--dir", CLIPPER_PROJECT_DIR, "--port", "5000"]
      : ["api.py"];

    const child = spawn(pythonCmd, launchArgs, {
      cwd: CLIPPER_PROJECT_DIR,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });

    child.once("error", () => {
      spawnFailed = true;
    });
    child.once("exit", () => {
      exitedEarly = true;
    });
    child.unref();

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (spawnFailed) return false;
      if (await checkClipperServerOnline()) return true;
      if (exitedEarly) {
        return await checkClipperServerOnline();
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }

    return await checkClipperServerOnline();
  })();

  try {
    return await clipperStartupPromise;
  } finally {
    clipperStartupPromise = null;
  }
}

function listClipperVideos(): LocalVideoFile[] {
  const results: LocalVideoFile[] = [];

  if (fs.existsSync(CLIPPER_OUTPUT_DIR)) {
    const files = fs
      .readdirSync(CLIPPER_OUTPUT_DIR)
      .filter((f) => /\.(mp4|webm|mov)$/i.test(f));

    for (const filename of files) {
      const fullPath = path.join(CLIPPER_OUTPUT_DIR, filename);
      const stat = fs.statSync(fullPath);
      const baseTitle = filename
        .replace(/\.(mp4|webm|mov)$/i, "")
        .replace(/[_-]+/g, " ")
        .trim();

      results.push({
        id: `clipper_${filename}`,
        filename,
        title: baseTitle,
        description: "កាត់ត និងរចនាដោយ Khmer Video Clipper Pro",
        tags: ["khmer", "shorts", "clipperpro"],
        source: "clipper",
        sizeBytes: stat.size,
        sizeFormatted: formatBytes(stat.size),
        createdAt: stat.mtime.toISOString(),
        streamUrl: `/api/pipeline/media?source=clipper&file=${encodeURIComponent(
          filename
        )}`,
      });
    }
  }

  if (fs.existsSync(CLIPPER_PROJECT_DIR)) {
    const rootFiles = fs
      .readdirSync(CLIPPER_PROJECT_DIR)
      .filter((f) => /\.(mp4|webm)$/i.test(f));

    for (const filename of rootFiles) {
      const fullPath = path.join(CLIPPER_PROJECT_DIR, filename);
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;
      const baseTitle = filename
        .replace(/\.(mp4|webm)$/i, "")
        .replace(/[_-]+/g, " ")
        .trim();

      results.push({
        id: `clipper_root_${filename}`,
        filename,
        title: `[Clipper Project] ${baseTitle}`,
        description: "វីដេអូពីគម្រោង Khmer Video Clipper Pro",
        tags: ["khmer", "video"],
        source: "clipper_root",
        sizeBytes: stat.size,
        sizeFormatted: formatBytes(stat.size),
        createdAt: stat.mtime.toISOString(),
        streamUrl: `/api/pipeline/media?source=clipper_root&file=${encodeURIComponent(
          filename
        )}`,
      });
    }
  }

  return results.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

let cachedStretchBugCheck: {
  url: string;
  detected: boolean;
  checkedAt: number;
} | null = null;

async function checkClipperStretchBugStatus(
  serverUrl: string,
  forceRefresh = false
): Promise<boolean> {
  const cleanBase = serverUrl.replace(/\/+$/, "");
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedStretchBugCheck &&
    cachedStretchBugCheck.url === cleanBase &&
    now - cachedStretchBugCheck.checkedAt < 15_000
  ) {
    return cachedStretchBugCheck.detected;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`${cleanBase}/app.js`, {
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return false;
    const text = await res.text();
    const detected = text.includes('getElementById("studioVideoPlayer")');
    cachedStretchBugCheck = { url: cleanBase, detected, checkedAt: now };
    return detected;
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  const folderExists = fs.existsSync(path.join(CLIPPER_PROJECT_DIR, "api.py"));
  const shouldAutoStart = request.nextUrl.searchParams.get("autostart") === "1";
  const includeOld = request.nextUrl.searchParams.get("includeOld") === "1";
  const forceStretchCheck = request.nextUrl.searchParams.get("checkStretch") === "1";
  const lanIps = getServerLanIps();

  if (folderExists) {
    let serverOnline = await checkClipperServerOnline();
    if (!serverOnline && shouldAutoStart) {
      serverOnline = await startClipperServerAndWait(12000, 350);
    }
    const stretchBugDetected = serverOnline
      ? await checkClipperStretchBugStatus("http://127.0.0.1:5000", forceStretchCheck)
      : false;

    return NextResponse.json({
      folderExists: true,
      isRemoteServer: false,
      remoteHost: null,
      clipperDir: CLIPPER_PROJECT_DIR,
      outputDir: CLIPPER_OUTPUT_DIR,
      serverOnline,
      serverUrl: "http://localhost:5000",
      stretchBugDetected,
      lanIps,
      staleClipsCount: 0,
      clips: listClipperVideos(),
    });
  }

  const remote = await fetchRemoteClipperState(shouldAutoStart, includeOld);
  if (remote) {
    const stretchBugDetected = remote.serverOnline
      ? await checkClipperStretchBugStatus(remote.serverUrl, forceStretchCheck)
      : false;
    return NextResponse.json({
      folderExists: true,
      isRemoteServer: true,
      remoteHost: remote.remoteHost,
      clipperDir: `http://${remote.remoteHost}:5000`,
      outputDir: `http://${remote.remoteHost}:5000/output_clips`,
      serverOnline: remote.serverOnline,
      serverUrl: remote.serverUrl,
      stretchBugDetected,
      lanIps,
      staleClipsCount: remote.staleClipsCount,
      clips: remote.clips,
    });
  }

  return NextResponse.json({
    folderExists: false,
    isRemoteServer: false,
    remoteHost: null,
    clipperDir: CLIPPER_PROJECT_DIR,
    outputDir: CLIPPER_OUTPUT_DIR,
    serverOnline: false,
    serverUrl: "http://localhost:5000",
    stretchBugDetected: false,
    lanIps,
    staleClipsCount: 0,
    clips: [],
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const action = body?.action;

    if (action === "start_server") {
      if (fs.existsSync(path.join(CLIPPER_PROJECT_DIR, "api.py"))) {
        const onlineNow = await startClipperServerAndWait();
        return NextResponse.json({
          serverOnline: onlineNow,
          isRemoteServer: false,
          serverUrl: "http://localhost:5000",
          lanIps: getServerLanIps(),
          message: onlineNow
            ? "បានបើក Khmer Video Clipper Pro ស្ងាត់ៗលើ Port 5000 រួចរាល់!"
            : "បានបញ្ជាបើក Clipper Pro ប៉ុន្តែ Port 5000 មិនទាន់ឆ្លើយតបទាន់ពេល (សូមសាកល្បងម្ដងទៀត)។",
        });
      }

      const remote = await fetchRemoteClipperState(true, false);
      if (remote) {
        return NextResponse.json({
          serverOnline: remote.serverOnline,
          isRemoteServer: true,
          remoteHost: remote.remoteHost,
          serverUrl: remote.serverUrl,
          lanIps: getServerLanIps(),
          message: remote.serverOnline
            ? `បានភ្ជាប់ និងបើក Clipper Pro លើ PC Server (${remote.remoteHost}:5000) ដោយស្វ័យប្រវត្តិ!`
            : `រកឃើញ PC Server (${remote.remoteHost}) ប៉ុន្តែ Port 5000 មិនទាន់ឆ្លើយតបទេ។`,
        });
      }

      return NextResponse.json(
        {
          error:
            "រកមិនឃើញម៉ាស៊ីន PC Server (Port 5000) នៅក្នុងវង់ Wi-Fi នេះទេ។ សូមប្រាកដថា PC Server កំពុងបើកដំណើរការ។",
        },
        { status: 404 }
      );
    }

    if (action === "delete_clip" || action === "clear_clips") {
      const targetFilename =
        typeof body?.filename === "string" ? path.basename(body.filename) : undefined;

      if (fs.existsSync(CLIPPER_OUTPUT_DIR)) {
        let deleted = 0;
        const files = fs
          .readdirSync(CLIPPER_OUTPUT_DIR)
          .filter((f) => /\.(mp4|webm|mov)$/i.test(f));
        for (const f of files) {
          if (targetFilename && f !== targetFilename) continue;
          const full = path.resolve(CLIPPER_OUTPUT_DIR, f);
          if (full.startsWith(path.resolve(CLIPPER_OUTPUT_DIR)) && fs.existsSync(full)) {
            fs.unlinkSync(full);
            deleted += 1;
          }
        }
        return NextResponse.json({
          success: true,
          removedCount: deleted,
          clips: listClipperVideos(),
        });
      }

      const cleared = await clearRemoteClipperClips(targetFilename);
      const remote = await fetchRemoteClipperState(false, false);
      return NextResponse.json({
        success: true,
        removedCount: cleared.removedCount,
        remoteDeleted: cleared.remoteDeleted,
        staleClipsCount: remote?.staleClipsCount || 0,
        clips: remote?.clips || [],
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to control Clipper Pro";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

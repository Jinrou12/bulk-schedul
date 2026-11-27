import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync, spawn } from "child_process";
import { LocalVideoFile } from "@/app/api/pipeline/download/route";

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

  // Check standard user/system Python installations on Windows before PATH stubs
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

  // 1. Scan output_clips directory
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

  // 2. Also scan root of Vdo to clip multi for sample/working MP4s if any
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

export async function GET(request: NextRequest) {
  const folderExists = fs.existsSync(path.join(CLIPPER_PROJECT_DIR, "api.py"));
  let serverOnline = await checkClipperServerOnline();

  // Silent Auto-Wake on PC Server when any browser/client opens the Studio or Stage 2!
  const shouldAutoStart = request.nextUrl.searchParams.get("autostart") === "1";
  if (!serverOnline && folderExists && shouldAutoStart) {
    serverOnline = await startClipperServerAndWait(12000, 350);
  }

  const clips = listClipperVideos();
  const lanIps = getServerLanIps();

  return NextResponse.json({
    folderExists,
    clipperDir: CLIPPER_PROJECT_DIR,
    outputDir: CLIPPER_OUTPUT_DIR,
    serverOnline,
    serverUrl: "http://localhost:5000",
    lanIps,
    clips,
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const action = body?.action;

    if (action === "start_server") {
      if (!fs.existsSync(path.join(CLIPPER_PROJECT_DIR, "api.py"))) {
        return NextResponse.json(
          { error: "Khmer Video Clipper Pro directory not found on this PC" },
          { status: 404 }
        );
      }

      const onlineNow = await startClipperServerAndWait();

      return NextResponse.json({
        serverOnline: onlineNow,
        lanIps: getServerLanIps(),
        message: onlineNow
          ? "បានបើក Khmer Video Clipper Pro ស្ងាត់ៗលើ Port 5000 រួចរាល់!"
          : "បានបញ្ជាបើក Clipper Pro ប៉ុន្តែ Port 5000 មិនទាន់ឆ្លើយតបទាន់ពេល (សូមសាកល្បងម្ដងទៀត)។",
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to control Clipper Pro";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

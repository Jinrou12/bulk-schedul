import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { LocalVideoFile } from "@/app/api/pipeline/download/route";

export const dynamic = "force-dynamic";

const CLIPPER_PROJECT_DIR = path.resolve(process.cwd(), "..", "Vdo to clip multi");
const CLIPPER_OUTPUT_DIR = path.join(CLIPPER_PROJECT_DIR, "output_clips");

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function checkClipperServerOnline(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch("http://127.0.0.1:5000/", {
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

let clipperStartupPromise: Promise<boolean> | null = null;

async function startClipperServerAndWait(
  timeoutMs = 15000,
  intervalMs = 400
): Promise<boolean> {
  if (await checkClipperServerOnline()) {
    return true;
  }

  if (clipperStartupPromise) {
    return clipperStartupPromise;
  }

  clipperStartupPromise = (async () => {
    let spawnFailed = false;
    let exitedEarly = false;

    const child = spawn("python", ["api.py"], {
      cwd: CLIPPER_PROJECT_DIR,
      detached: true,
      stdio: "ignore",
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

export async function GET() {
  const folderExists = fs.existsSync(CLIPPER_PROJECT_DIR);
  const serverOnline = await checkClipperServerOnline();
  const clips = listClipperVideos();

  return NextResponse.json({
    folderExists,
    clipperDir: CLIPPER_PROJECT_DIR,
    outputDir: CLIPPER_OUTPUT_DIR,
    serverOnline,
    serverUrl: "http://localhost:5000",
    clips,
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const action = body?.action;

    if (action === "start_server") {
      if (!fs.existsSync(CLIPPER_PROJECT_DIR)) {
        return NextResponse.json(
          { error: "Khmer Video Clipper Pro directory not found" },
          { status: 404 }
        );
      }

      const onlineNow = await startClipperServerAndWait();

      return NextResponse.json({
        serverOnline: onlineNow,
        message: onlineNow
          ? "បានបើក Khmer Video Clipper Pro លើ Port 5000 រួចរាល់!"
          : "បានបញ្ជាបើក python api.py ប៉ុន្តែ Port 5000 មិនទាន់ឆ្លើយតបទាន់ពេល (សូមសាកល្បងម្ដងទៀត)។",
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to control Clipper Pro";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}


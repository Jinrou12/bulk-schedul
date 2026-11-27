import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { proxyRemoteClipperMedia } from "@/lib/remote-clipper-bridge";

export const dynamic = "force-dynamic";

const DOWNLOADS_DIR = path.join(process.cwd(), "downloads");
const CLIPPER_PROJECT_DIR = path.resolve(process.cwd(), "..", "Vdo to clip multi");
const CLIPPER_OUTPUT_DIR = path.join(CLIPPER_PROJECT_DIR, "output_clips");
const THUMBNAILS_DIR = path.join(process.cwd(), "thumbnails");

// Max 4MB per HTTP 206 range chunk so 3GB+ video files never exceed Node Buffer limits
const MAX_RANGE_CHUNK_BYTES = 4 * 1024 * 1024;

function resolveSafeMediaPath(source: string, filename: string): string | null {
  const safeName = path.basename(filename);
  if (!safeName || safeName.startsWith(".")) return null;

  let baseDir = DOWNLOADS_DIR;
  if (source === "clipper") {
    baseDir = CLIPPER_OUTPUT_DIR;
  } else if (source === "clipper_root") {
    baseDir = CLIPPER_PROJECT_DIR;
  } else if (source === "thumbnails") {
    baseDir = THUMBNAILS_DIR;
  }

  const fullPath = path.resolve(baseDir, safeName);
  if (!fullPath.startsWith(path.resolve(baseDir))) {
    return null;
  }
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const source = searchParams.get("source") || "downloads";
  const file = searchParams.get("file") || "";

  const fullPath = resolveSafeMediaPath(source, file);
  if (!fullPath) {
    // Stream transparently from PC Server over LAN (0 MB local disk!)
    if (
      source === "downloads" ||
      source === "thumbnails" ||
      source === "clipper" ||
      source === "clipper_root"
    ) {
      const proxied = await proxyRemoteClipperMedia(
        source,
        file,
        request.headers.get("range")
      );
      if (proxied) return proxied;
    }
    return NextResponse.json({ error: "Media file not found" }, { status: 404 });
  }

  const stat = fs.statSync(fullPath);
  const fileSize = stat.size;
  const ext = path.extname(fullPath).toLowerCase();
  const contentType =
    ext === ".jpg" || ext === ".jpeg"
      ? "image/jpeg"
      : ext === ".png"
      ? "image/png"
      : ext === ".webm"
      ? "video/webm"
      : "video/mp4";

  const range = request.headers.get("range");
  if (contentType.startsWith("video/")) {
    let start = 0;
    let end = Math.min(MAX_RANGE_CHUNK_BYTES - 1, fileSize - 1);

    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");
      start = Math.min(
        Math.max(0, parseInt(parts[0], 10) || 0),
        Math.max(0, fileSize - 1)
      );
      const requestedEnd = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      end = Math.min(
        requestedEnd,
        start + MAX_RANGE_CHUNK_BYTES - 1,
        fileSize - 1
      );
    }

    const chunkSize = Math.max(0, end - start + 1);
    const fileBuffer = Buffer.alloc(chunkSize);
    const fd = fs.openSync(fullPath, "r");
    try {
      fs.readSync(fd, fileBuffer, 0, chunkSize, start);
    } finally {
      fs.closeSync(fd);
    }

    return new NextResponse(fileBuffer, {
      status: 206,
      headers: {
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(chunkSize),
        "Content-Type": contentType,
      },
    });
  }

  const buffer = fs.readFileSync(fullPath);
  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Length": String(fileSize),
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
    },
  });
}

import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import {
  delegateDownloadUrlsToRemoteServer,
  downloadRemoteMediaToTempFile,
  fetchAcceptedRemoteDownloads,
  forwardDownloadActionToRemoteServer,
  forwardVideoToRemoteClipper,
} from "@/lib/remote-clipper-bridge";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);
const DOWNLOADS_DIR = path.join(process.cwd(), "downloads");
const THUMBNAILS_DIR = path.join(process.cwd(), "thumbnails");
const CLIPPER_PROJECT_DIR = path.resolve(process.cwd(), "..", "Vdo to clip multi");
const CLIPPER_OUTPUT_DIR = path.join(CLIPPER_PROJECT_DIR, "output_clips");

function resolveFfmpegBinary(): string {
  const candidates = [
    path.join(CLIPPER_PROJECT_DIR, "ffmpeg.exe"),
    path.join(
      CLIPPER_PROJECT_DIR,
      "dist",
      "KhmerVideoClipperPro",
      "_internal",
      "ffmpeg.exe"
    ),
    "ffmpeg",
  ];
  for (const c of candidates) {
    if (c !== "ffmpeg" && fs.existsSync(c)) return c;
  }
  return "ffmpeg";
}

function ensureDirs() {
  if (!fs.existsSync(DOWNLOADS_DIR)) {
    fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
  }
  if (!fs.existsSync(THUMBNAILS_DIR)) {
    fs.mkdirSync(THUMBNAILS_DIR, { recursive: true });
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type LocalVideoFile = {
  id: string;
  filename: string;
  title: string;
  description: string;
  tags: string[];
  source: "downloads" | "clipper" | "clipper_root";
  sizeBytes: number;
  sizeFormatted: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  createdAt: string;
  streamUrl: string;
  thumbnailUrl?: string;
};

export function listDownloadedFiles(): LocalVideoFile[] {
  ensureDirs();
  const entries = fs.readdirSync(DOWNLOADS_DIR);
  const videoFiles = entries.filter((f) => /\.(mp4|webm|mkv|mov)$/i.test(f));

  return videoFiles
    .map((filename) => {
      const fullPath = path.join(DOWNLOADS_DIR, filename);
      const stat = fs.statSync(fullPath);
      const baseName = filename.replace(/\.(mp4|webm|mkv|mov)$/i, "");

      let title = baseName.replace(/[_-]+/g, " ").trim();
      let description = "";
      let tags: string[] = ["ព្រះធម៌", "ភិក្ខុពិសី", "ទេសនា"];
      let durationSeconds: number | undefined;
      let width: number | undefined;
      let height: number | undefined;

      const metaPath = path.join(DOWNLOADS_DIR, `${baseName}.info.json`);
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
          if (meta.title) title = meta.title;
          if (meta.description)
            description = String(meta.description).slice(0, 4000);
          if (Array.isArray(meta.tags) && meta.tags.length > 0)
            tags = meta.tags.slice(0, 15);
          if (typeof meta.duration === "number") durationSeconds = meta.duration;
          if (typeof meta.width === "number") width = meta.width;
          if (typeof meta.height === "number") height = meta.height;
        } catch {
          // ignore
        }
      }

      const itemId = `dl_${filename}`;
      const savedThumbName = `${itemId.replace(/[^a-zA-Z0-9._-]/g, "_")}.jpg`;
      const hasSavedThumb = fs.existsSync(
        path.join(THUMBNAILS_DIR, savedThumbName)
      );

      return {
        id: itemId,
        filename,
        title,
        description,
        tags,
        source: "downloads" as const,
        sizeBytes: stat.size,
        sizeFormatted: formatBytes(stat.size),
        durationSeconds,
        width,
        height,
        createdAt: stat.mtime.toISOString(),
        streamUrl: `/api/pipeline/media?source=downloads&file=${encodeURIComponent(
          filename
        )}`,
        thumbnailUrl: hasSavedThumb
          ? `/api/pipeline/media?source=thumbnails&file=${encodeURIComponent(
              savedThumbName
            )}`
          : undefined,
      };
    })
    .sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
}

async function downloadWithYtDlpOrFetch(url: string): Promise<string> {
  ensureDirs();
  const timestamp = Date.now();

  if (/\.(mp4|webm)(\?.*)?$/i.test(url)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching video URL`);
    const arrayBuffer = await res.arrayBuffer();
    const urlPath = new URL(url).pathname;
    const rawName = path.basename(urlPath) || `video_${timestamp}.mp4`;
    const cleanName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const targetPath = path.join(DOWNLOADS_DIR, cleanName);
    fs.writeFileSync(targetPath, Buffer.from(arrayBuffer));
    return cleanName;
  }

  // Prefer H.264 (avc1) over HEVC/bytevc1 so HTML5 <video> and <canvas> work in all browsers!
  const outputTemplate = path.join(DOWNLOADS_DIR, `tiktok_%(id)s.%(ext)s`);
  const args = [
    "--no-playlist",
    "-S",
    "vcodec:h264,res,acodec:m4a",
    "-f",
    "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
    "--merge-output-format",
    "mp4",
    "--write-info-json",
    "-o",
    outputTemplate,
    url,
  ];

  const ytDlpCandidates = [
    ["python", ["-m", "yt_dlp", ...args]],
    [
      "C:\\Users\\Visal\\AppData\\Local\\Python\\pythoncore-3.14-64\\Scripts\\yt-dlp.exe",
      args,
    ],
    ["yt-dlp", args],
  ] as const;

  let lastErr = "";
  for (const [cmd, cmdArgs] of ytDlpCandidates) {
    try {
      await execFileAsync(cmd, [...cmdArgs], { timeout: 180_000 });
      return `Downloaded via ${cmd}`;
    } catch (e: unknown) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }

  throw new Error(`Could not download URL (${lastErr}).`);
}

async function listMergedDownloadedFiles(): Promise<LocalVideoFile[]> {
  const localFiles = listDownloadedFiles();
  if (fs.existsSync(CLIPPER_PROJECT_DIR)) {
    return localFiles;
  }
  const remoteFiles = await fetchAcceptedRemoteDownloads();
  const map = new Map<string, LocalVideoFile>();
  for (const f of [...localFiles, ...remoteFiles]) {
    if (!map.has(f.filename)) {
      map.set(f.filename, f);
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function GET() {
  const files = await listMergedDownloadedFiles();
  return NextResponse.json({ files });
}

export async function POST(request: NextRequest) {
  ensureDirs();
  const contentType = request.headers.get("content-type") || "";

  if (contentType.includes("multipart/form-data")) {
    try {
      const formData = await request.formData();
      const uploadedFiles = formData.getAll("files") as File[];
      if (!uploadedFiles || uploadedFiles.length === 0) {
        return NextResponse.json({ error: "No files uploaded" }, { status: 400 });
      }

      const savedNames: string[] = [];
      for (const file of uploadedFiles) {
        const arrayBuf = await file.arrayBuffer();
        const safeName = file.name.replace(
          /[^a-zA-Z0-9._\u1780-\u17FF -]/g,
          "_"
        );
        const outPath = path.join(DOWNLOADS_DIR, safeName);
        fs.writeFileSync(outPath, Buffer.from(arrayBuf));
        savedNames.push(safeName);
      }

      return NextResponse.json({
        saved: savedNames,
        files: await listMergedDownloadedFiles(),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Upload failed";
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  try {
    const body = await request.json();
    const action = body?.action || "download_url";

    if (action === "download_url") {
      const urls: string[] = Array.isArray(body.urls)
        ? body.urls
        : body.url
        ? [body.url]
        : [];
      const cleanUrls = urls.map((u) => u.trim()).filter(Boolean);
      if (cleanUrls.length === 0) {
        return NextResponse.json(
          { error: "Please enter at least one video URL" },
          { status: 400 }
        );
      }

      // Client PC without local yt-dlp/Clipper: delegate URL download to PC Server automatically (0 MB local storage!)
      if (!fs.existsSync(CLIPPER_PROJECT_DIR)) {
        const delegated = await delegateDownloadUrlsToRemoteServer(cleanUrls);
        if (delegated) {
          return NextResponse.json({
            downloaded: delegated.downloaded,
            errors: delegated.errors,
            files: await listMergedDownloadedFiles(),
          });
        }
      }

      const downloaded: string[] = [];
      const errors: Array<{ url: string; error: string }> = [];

      for (const url of cleanUrls) {
        try {
          const info = await downloadWithYtDlpOrFetch(url);
          downloaded.push(info);
        } catch (dlErr: unknown) {
          errors.push({
            url,
            error:
              dlErr instanceof Error ? dlErr.message : "Download failed",
          });
        }
      }

      return NextResponse.json({
        downloaded,
        errors,
        files: await listMergedDownloadedFiles(),
      });
    }

    // =========================================================================
    // 1-CLICK FFMPEG TIKTOK 9:16 -> YOUTUBE 16:9 SPLIT-SCREEN DHARMA CONVERTER
    // (Crops out top white TikTok caption box + Places monk on right + Overlays
    // feathered story & 2-line Khmer title on left + Trims last 5s TikTok outro!)
    // =========================================================================
    if (action === "render_dharma_16_9") {
      const filename = path.basename(body.filename || "");
      const sourcePath = path.join(DOWNLOADS_DIR, filename);
      if (!filename) {
        return NextResponse.json(
          { error: "Missing video filename" },
          { status: 400 }
        );
      }
      if (!fs.existsSync(sourcePath) && !fs.existsSync(CLIPPER_PROJECT_DIR)) {
        const proxied = await forwardDownloadActionToRemoteServer(body);
        if (proxied) {
          return NextResponse.json(
            {
              ...proxied.data,
              files: await listMergedDownloadedFiles(),
            },
            { status: proxied.status }
          );
        }
      }
      if (!fs.existsSync(sourcePath)) {
        return NextResponse.json(
          { error: `Source video not found: ${filename}` },
          { status: 404 }
        );
      }

      const overlayPngDataUrl: string | undefined = body.overlayPngDataUrl;
      const thumbnailJpgDataUrl: string | undefined = body.thumbnailJpgDataUrl;
      const cleanTitle: string =
        (body.cleanTitle || "កូនស្ដីឱ្យម្ដាយ | #ភិក្ខុពិសី").trim();
      const trimOutroSeconds =
        typeof body.trimOutroSeconds === "number" ? body.trimOutroSeconds : 5;
      const cropTopPercent =
        typeof body.cropTopPercent === "number" ? body.cropTopPercent : 30;
      const maxDurationSeconds =
        typeof body.maxDurationSeconds === "number"
          ? body.maxDurationSeconds
          : undefined;

      // Read source duration from .info.json if available
      const baseName = filename.replace(/\.(mp4|webm|mkv|mov)$/i, "");
      const metaPath = path.join(DOWNLOADS_DIR, `${baseName}.info.json`);
      let sourceDuration = 600;
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
          if (typeof meta.duration === "number" && meta.duration > 10) {
            sourceDuration = meta.duration;
          }
        } catch {
          // ignore
        }
      }

      const targetDuration = maxDurationSeconds
        ? Math.min(maxDurationSeconds, Math.max(5, sourceDuration - trimOutroSeconds))
        : Math.max(5, sourceDuration - trimOutroSeconds);

      const outBase = `dharma_16x9_${baseName.replace(/^tiktok_/, "")}`;
      const outFilename = `${outBase}.mp4`;
      const outPath = path.join(DOWNLOADS_DIR, outFilename);

      // Save overlay PNG if provided
      const overlayPngPath = path.join(THUMBNAILS_DIR, `${outBase}_overlay.png`);
      let hasOverlayPng = false;
      if (overlayPngDataUrl) {
        const m = overlayPngDataUrl.match(/^data:image\/png;base64,(.+)$/);
        if (m) {
          fs.writeFileSync(overlayPngPath, Buffer.from(m[1], "base64"));
          hasOverlayPng = true;
        }
      }

      // Save custom thumbnail JPG if provided
      if (thumbnailJpgDataUrl) {
        const m = thumbnailJpgDataUrl.match(
          /^data:image\/(jpeg|jpg|png);base64,(.+)$/
        );
        if (m) {
          const itemId = `dl_${outFilename}`;
          const safeThumb = `${itemId.replace(/[^a-zA-Z0-9._-]/g, "_")}.jpg`;
          fs.writeFileSync(
            path.join(THUMBNAILS_DIR, safeThumb),
            Buffer.from(m[2], "base64")
          );
        }
      }

      const ffmpegBin = resolveFfmpegBinary();
      const topRatio = Math.min(0.5, Math.max(0, cropTopPercent / 100)).toFixed(2);
      const keepHeightRatio = (0.96 - Number(topRatio)).toFixed(2);

      // FFmpeg filter with STRICT 1:1 proportional aspect ratio (crop=iw:iw*720/760:0:ih*topRatio)
      // 1. Crop off top TikTok caption box (top 31%) from the 9:16 video with exact 760:720 aspect ratio (zero face stretching!)
      // 2. Scale cropped monk region to 760x720 and place on right side of 1280x720 canvas (x=520)
      // 3. Overlay the feathered left-half Story & 2-Line Khmer Title PNG on top!
      const filterComplex = hasOverlayPng
        ? `[0:v]crop=iw:min(ih*${keepHeightRatio}\\,iw*720/760):0:ih*${topRatio},scale=760:720:force_original_aspect_ratio=increase,crop=760:720,pad=1280:720:520:0:color=#c8bfb0[bg];[1:v]scale=1280:720[ov];[bg][ov]overlay=0:0,format=yuv420p[vout]`
        : `[0:v]crop=iw:ih*${keepHeightRatio}:0:ih*${topRatio},scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=#181b24,format=yuv420p[vout]`;

      const ffArgs = [
        "-y",
        "-i",
        sourcePath,
        ...(hasOverlayPng ? ["-i", overlayPngPath] : []),
        "-t",
        String(targetDuration),
        "-filter_complex",
        filterComplex,
        "-map",
        "[vout]",
        "-map",
        "0:a?",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "23",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-map_metadata",
        "-1",
        "-movflags",
        "+faststart",
        outPath,
      ];

      await execFileAsync(ffmpegBin, ffArgs, { timeout: 300_000 });

      // Write clean companion .info.json for the converted 16:9 video
      const outMetaPath = path.join(DOWNLOADS_DIR, `${outBase}.info.json`);
      fs.writeFileSync(
        outMetaPath,
        JSON.stringify(
          {
            id: outBase,
            title: cleanTitle,
            description: `${cleanTitle}\n\nព្រះធម៌ទេសនាដោយ ព្រះភិក្ខុអគ្គធម្មោ ពិសី\n#ភិក្ខុពិសី #ទេសនា #ព្រះធម៌`,
            tags: ["ភិក្ខុពិសី", "ព្រះភិក្ខុអគ្គធម្មោពិសី", "ទេសនា", "ព្រះធម៌", "កូនស្ដីឱ្យម្ដាយ"],
            duration: targetDuration,
            width: 1280,
            height: 720,
          },
          null,
          2
        ),
        "utf-8"
      );

      // Also copy into Clipper Pro output_clips so it appears in Stage 2 & Stage 3 immediately
      if (fs.existsSync(CLIPPER_OUTPUT_DIR)) {
        try {
          fs.copyFileSync(outPath, path.join(CLIPPER_OUTPUT_DIR, outFilename));
        } catch {
          // ignore
        }
      }

      const allFiles = listDownloadedFiles();
      const createdItem = allFiles.find((f) => f.filename === outFilename);

      return NextResponse.json({
        success: true,
        message: `បានបម្លែងទៅជា 16:9 YouTube (កាត់អក្សរខាងលើ ${cropTopPercent}% + កាត់ចុង ${trimOutroSeconds}s ➔ សល់ ${targetDuration}s) រួចរាល់!`,
        createdItem,
        files: allFiles,
      });
    }

    // =========================================================================
    // 100% PIXEL-EXACT WYSIWYG TRANSPARENT PNG TEXT OVERLAY BURN-IN
    // Preserves Stage 2 Mask/Edit 100% untouched — overlays the exact PNG 1:1!
    // =========================================================================
    if (action === "burn_text_overlay") {
      const filename = path.basename(body.filename || "");
      const source: "downloads" | "clipper" | "clipper_root" =
        body.source === "clipper" || body.source === "clipper_root"
          ? body.source
          : "downloads";

      const baseDir =
        source === "clipper"
          ? CLIPPER_OUTPUT_DIR
          : source === "clipper_root"
          ? CLIPPER_PROJECT_DIR
          : DOWNLOADS_DIR;
      let sourcePath = path.resolve(baseDir, filename);
      let tempRemoteSourcePath: string | null = null;

      if (
        (!sourcePath.startsWith(path.resolve(baseDir)) ||
          !fs.existsSync(sourcePath)) &&
        filename &&
        !fs.existsSync(CLIPPER_PROJECT_DIR)
      ) {
        // If source === "downloads" lives on PC Server, let PC Server run FFmpeg directly (0 MB local!)
        if (source === "downloads") {
          const proxied = await forwardDownloadActionToRemoteServer(body);
          if (proxied) {
            return NextResponse.json(
              {
                ...proxied.data,
                files: await listMergedDownloadedFiles(),
              },
              { status: proxied.status }
            );
          }
        }
        tempRemoteSourcePath = await downloadRemoteMediaToTempFile(
          source,
          filename,
          DOWNLOADS_DIR
        );
        if (tempRemoteSourcePath) {
          sourcePath = tempRemoteSourcePath;
        }
      }

      if (!filename || !fs.existsSync(sourcePath)) {
        return NextResponse.json(
          { error: `រកមិនឃើញឯកសារវីដេអូដើម៖ ${filename}` },
          { status: 404 }
        );
      }

      const overlayPngDataUrl: string | undefined = body.overlayPngDataUrl;
      const pngMatch = overlayPngDataUrl?.match(/^data:image\/png;base64,(.+)$/);
      if (!pngMatch) {
        return NextResponse.json(
          { error: "Missing transparent PNG text overlay data" },
          { status: 400 }
        );
      }

      const baseName = filename
        .replace(/\.(mp4|webm|mkv|mov)$/i, "")
        .replace(/^final_/, "");
      const stamp = Date.now().toString().slice(-6);
      const outBase = `final_${baseName}_${stamp}`;
      const outFilename = `${outBase}.mp4`;
      const outPath = path.join(DOWNLOADS_DIR, outFilename);

      const overlayPngPath = path.join(THUMBNAILS_DIR, `${outBase}_text_overlay.png`);
      fs.writeFileSync(overlayPngPath, Buffer.from(pngMatch[1], "base64"));

      const cleanTitle: string = (body.cleanTitle || baseName).trim();
      const saveCustomThumbnail = Boolean(body.saveCustomThumbnail);
      const thumbnailJpgDataUrl: string | undefined = body.thumbnailJpgDataUrl;

      if (saveCustomThumbnail && thumbnailJpgDataUrl) {
        const tm = thumbnailJpgDataUrl.match(
          /^data:image\/(jpeg|jpg|png);base64,(.+)$/
        );
        if (tm) {
          const itemId = `dl_${outFilename}`;
          const safeThumb = `${itemId.replace(/[^a-zA-Z0-9._-]/g, "_")}.jpg`;
          fs.writeFileSync(
            path.join(THUMBNAILS_DIR, safeThumb),
            Buffer.from(tm[2], "base64")
          );
        }
      }

      const ffmpegBin = resolveFfmpegBinary();
      // Scale transparent PNG 1:1 to exact source video frame size and overlay at (0,0) — zero crop, zero mask loss!
      const filterComplex =
        "[1:v][0:v]scale2ref=w=iw:h=ih[ov][base];[base][ov]overlay=0:0:format=auto,format=yuv420p[vout]";

      const ffArgs = [
        "-y",
        "-i",
        sourcePath,
        "-i",
        overlayPngPath,
        "-filter_complex",
        filterComplex,
        "-map",
        "[vout]",
        "-map",
        "0:a?",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-map_metadata",
        "-1",
        "-movflags",
        "+faststart",
        outPath,
      ];

      try {
        await execFileAsync(ffmpegBin, ffArgs, { timeout: 300_000 });
      } finally {
        try {
          if (fs.existsSync(overlayPngPath)) fs.unlinkSync(overlayPngPath);
        } catch {
          // ignore cleanup error
        }
        if (tempRemoteSourcePath) {
          try {
            if (fs.existsSync(tempRemoteSourcePath)) {
              fs.unlinkSync(tempRemoteSourcePath);
            }
          } catch {
            // ignore temp remote cleanup error
          }
        }
      }

      const outMetaPath = path.join(DOWNLOADS_DIR, `${outBase}.info.json`);
      fs.writeFileSync(
        outMetaPath,
        JSON.stringify(
          {
            id: outBase,
            title: cleanTitle,
            description: `${cleanTitle}\n\n#ភិក្ខុពិសី #ព្រះធម៌ទេសនា`,
            tags: ["ភិក្ខុពិសី", "ព្រះធម៌ទេសនា", "khmer"],
          },
          null,
          2
        ),
        "utf-8"
      );

      const allFiles = await listMergedDownloadedFiles();
      const createdItem = allFiles.find((f) => f.filename === outFilename);

      return NextResponse.json({
        success: true,
        message: "បានបាញ់អក្សរចូលសាច់វីដេអូ 100% ដូច Preview រួចរាល់!",
        createdItem,
        files: allFiles,
      });
    }

    if (action === "send_to_clipper") {
      const filename = path.basename(body.filename || "");
      const sourcePath = path.join(DOWNLOADS_DIR, filename);
      if (!filename) {
        return NextResponse.json(
          { error: "Source video file not found" },
          { status: 404 }
        );
      }

      if (!fs.existsSync(CLIPPER_PROJECT_DIR)) {
        const remoteForwarded = await forwardVideoToRemoteClipper(
          fs.existsSync(sourcePath) ? sourcePath : null,
          filename
        );
        if (remoteForwarded) {
          return NextResponse.json({
            success: true,
            filename,
            clipperStreamPath: remoteForwarded.clipperStreamPath,
            message: remoteForwarded.message,
            remoteHost: remoteForwarded.remoteHost,
          });
        }
        return NextResponse.json(
          {
            error:
              "រកមិនឃើញថត Clipper Pro ក្នុងម៉ាស៊ីននេះ និងមិនអាចភ្ជាប់ទៅ PC Server លើវង់ Wi-Fi បានទេ។",
          },
          { status: 404 }
        );
      }

      if (!fs.existsSync(sourcePath)) {
        return NextResponse.json(
          { error: "Source video file not found" },
          { status: 404 }
        );
      }

      if (!fs.existsSync(CLIPPER_OUTPUT_DIR)) {
        fs.mkdirSync(CLIPPER_OUTPUT_DIR, { recursive: true });
      }

      const destClipperFile = path.join(CLIPPER_PROJECT_DIR, filename);
      const destOutputClipsFile = path.join(CLIPPER_OUTPUT_DIR, filename);
      const destUserVideo = path.join(CLIPPER_PROJECT_DIR, "user_video.mp4");
      fs.copyFileSync(sourcePath, destClipperFile);
      fs.copyFileSync(sourcePath, destOutputClipsFile);
      fs.copyFileSync(sourcePath, destUserVideo);

      return NextResponse.json({
        success: true,
        filename,
        clipperStreamPath: `/output_clips/${encodeURIComponent(filename)}`,
        message: `បានបញ្ជូន "${filename}" ចូលទៅកាន់ផ្ទាំងកាត់ត Khmer Video Clipper Pro (Screen 3)!`,
        clipperPath: destClipperFile,
      });
    }

    if (action === "delete") {
      const filename = path.basename(body.filename || "");
      const targetPath = path.join(DOWNLOADS_DIR, filename);
      if (filename && fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      } else if (filename && !fs.existsSync(CLIPPER_PROJECT_DIR)) {
        await forwardDownloadActionToRemoteServer({
          action: "delete",
          filename,
        });
      }
      return NextResponse.json({ files: await listMergedDownloadedFiles() });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { getAuthenticatedYouTubeClient } from "@/lib/channel-vault";
import { downloadRemoteMediaToTempFile } from "@/lib/remote-clipper-bridge";

export const dynamic = "force-dynamic";

const DOWNLOADS_DIR = path.join(process.cwd(), "downloads");
const CLIPPER_PROJECT_DIR = path.resolve(process.cwd(), "..", "Vdo to clip multi");
const CLIPPER_OUTPUT_DIR = path.join(CLIPPER_PROJECT_DIR, "output_clips");
const THUMBNAILS_DIR = path.join(process.cwd(), "thumbnails");

type LocalUploadJobItem = {
  id: string;
  filename: string;
  source: "downloads" | "clipper" | "clipper_root";
  title: string;
  description: string;
  tags: string[];
  categoryId?: string;
  privacyStatus: "private" | "unlisted" | "public";
  publishAt?: string | null;
  madeForKids?: boolean;
  uploadCustomThumbnail?: boolean;
  deleteFileAfterUpload?: boolean;
  thumbnailDataUrl?: string | null;
};

function resolveLocalVideoFile(
  source: LocalUploadJobItem["source"],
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

export async function POST(request: NextRequest) {
  const session = await getServerSession(getAuthOptions());

  try {
    const body = await request.json();
    const { channelId, items }: { channelId?: string; items: LocalUploadJobItem[] } =
      body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: "No video items provided for upload" },
        { status: 400 }
      );
    }

    const { youtube } = await getAuthenticatedYouTubeClient({
      channelId,
      fallbackAccessToken: session?.accessToken,
    });

    const results: Array<{
      localId: string;
      youtubeVideoId: string;
      title: string;
      privacyStatus: string;
      publishAt?: string | null;
      thumbnailSet: boolean;
      deletedTempFile: boolean;
    }> = [];
    const errors: Array<{ localId: string; title: string; error: string }> = [];

    for (const item of items) {
      let tempPulledRemotePath: string | null = null;
      let videoFilePath = resolveLocalVideoFile(item.source, item.filename);
      if (!videoFilePath) {
        tempPulledRemotePath = await downloadRemoteMediaToTempFile(
          item.source,
          item.filename,
          DOWNLOADS_DIR
        );
        if (tempPulledRemotePath) {
          videoFilePath = tempPulledRemotePath;
        }
      }
      if (!videoFilePath) {
        errors.push({
          localId: item.id,
          title: item.title,
          error: `Local video file not found: ${item.filename}`,
        });
        continue;
      }

      const hasSchedule = Boolean(item.publishAt);
      if (hasSchedule && item.publishAt) {
        const dt = new Date(item.publishAt);
        if (isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
          errors.push({
            localId: item.id,
            title: item.title,
            error: "Scheduled publishAt time must be in the future",
          });
          continue;
        }
      }

      try {
        const insertResponse = await youtube.videos.insert({
          part: ["snippet", "status"],
          requestBody: {
            snippet: {
              title: (item.title || "Untitled").slice(0, 100),
              description: item.description || "",
              tags: item.tags || [],
              categoryId: item.categoryId || "22",
            },
            status: {
              privacyStatus: hasSchedule ? "private" : item.privacyStatus || "private",
              publishAt:
                hasSchedule && item.publishAt
                  ? new Date(item.publishAt).toISOString()
                  : undefined,
              selfDeclaredMadeForKids: Boolean(item.madeForKids),
            },
          },
          media: {
            body: fs.createReadStream(videoFilePath),
          },
        });

        const youtubeVideoId = insertResponse.data.id;
        let thumbnailSet = false;

        if (youtubeVideoId) {
          // Only upload a separate custom YouTube thumbnail when explicitly enabled for this video.
          // By default, YouTube uses the video itself (which already has Mask + Khmer text burned in).
          const shouldUploadThumb = item.uploadCustomThumbnail === true;
          let thumbBuffer: Buffer | null = null;
          if (shouldUploadThumb && item.thumbnailDataUrl) {
            const match = item.thumbnailDataUrl.match(
              /^data:image\/(jpeg|jpg|png);base64,(.+)$/
            );
            if (match) {
              thumbBuffer = Buffer.from(match[2], "base64");
            }
          } else if (shouldUploadThumb) {
            const savedThumbPath = path.join(
              THUMBNAILS_DIR,
              `${item.id.replace(/[^a-zA-Z0-9._-]/g, "_")}.jpg`
            );
            if (fs.existsSync(savedThumbPath)) {
              thumbBuffer = fs.readFileSync(savedThumbPath);
            }
          }

          if (thumbBuffer && thumbBuffer.length <= 2 * 1024 * 1024) {
            try {
              await youtube.thumbnails.set({
                videoId: youtubeVideoId,
                media: {
                  mimeType: "image/jpeg",
                  body: Readable.from(thumbBuffer),
                },
              });
              thumbnailSet = true;
            } catch (thumbErr) {
              console.warn(
                `Uploaded video ${youtubeVideoId}, but custom thumbnail upload failed:`,
                thumbErr
              );
            }
          }

          // Zero-Footprint PC Disk Protection: auto-delete temporary exported video file right after YouTube upload succeeds
          let deletedTempFile = false;
          if (item.deleteFileAfterUpload === true) {
            try {
              const resolvedPath = path.resolve(videoFilePath);
              const allowedCleanupRoots = [
                path.resolve(DOWNLOADS_DIR),
                path.resolve(CLIPPER_OUTPUT_DIR),
              ];
              const isInsideAllowed = allowedCleanupRoots.some((root) =>
                resolvedPath.startsWith(root + path.sep)
              );
              if (isInsideAllowed && fs.existsSync(resolvedPath)) {
                fs.unlinkSync(resolvedPath);
                deletedTempFile = true;
                // Also remove companion .info.json if this was a final_ temporary export
                if (path.basename(resolvedPath).startsWith("final_")) {
                  const metaPath = resolvedPath.replace(/\.[^/.]+$/, ".info.json");
                  if (fs.existsSync(metaPath)) {
                    fs.unlinkSync(metaPath);
                  }
                }
              }
            } catch (cleanupErr) {
              console.warn("Temp exported video cleanup warning:", cleanupErr);
            }
          }

          results.push({
            localId: item.id,
            youtubeVideoId,
            title: item.title,
            privacyStatus: hasSchedule ? "scheduled" : item.privacyStatus,
            publishAt: item.publishAt || null,
            thumbnailSet,
            deletedTempFile,
          });
        }
      } catch (uploadErr: unknown) {
        const msg =
          uploadErr instanceof Error ? uploadErr.message : "Upload failed";
        errors.push({
          localId: item.id,
          title: item.title,
          error: msg,
        });
      } finally {
        if (tempPulledRemotePath && fs.existsSync(tempPulledRemotePath)) {
          try {
            fs.unlinkSync(tempPulledRemotePath);
          } catch {
            // ignore
          }
        }
      }
    }

    return NextResponse.json({
      results,
      errors,
      summary: {
        total: items.length,
        succeeded: results.length,
        failed: errors.length,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Upload route failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}


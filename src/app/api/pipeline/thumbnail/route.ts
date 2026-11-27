import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { getAuthenticatedYouTubeClient } from "@/lib/channel-vault";

export const dynamic = "force-dynamic";

const THUMBNAILS_DIR = path.join(process.cwd(), "thumbnails");

function ensureThumbnailsDir() {
  if (!fs.existsSync(THUMBNAILS_DIR)) {
    fs.mkdirSync(THUMBNAILS_DIR, { recursive: true });
  }
}

export async function POST(request: NextRequest) {
  ensureThumbnailsDir();
  try {
    const body = await request.json();
    const { itemId, dataUrl, uploadToYouTube, channelId } = body;

    if (!itemId || !dataUrl || typeof dataUrl !== "string") {
      return NextResponse.json(
        { error: "itemId and dataUrl are required" },
        { status: 400 }
      );
    }

    const base64Match = dataUrl.match(/^data:image\/(jpeg|jpg|png);base64,(.+)$/);
    if (!base64Match) {
      return NextResponse.json(
        { error: "Invalid image dataUrl format" },
        { status: 400 }
      );
    }

    const imageBuffer = Buffer.from(base64Match[2], "base64");
    if (imageBuffer.length > 2 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Thumbnail exceeds YouTube's 2MB limit" },
        { status: 400 }
      );
    }

    const safeFile = `${itemId.replace(/[^a-zA-Z0-9._-]/g, "_")}.jpg`;
    const filePath = path.join(THUMBNAILS_DIR, safeFile);
    fs.writeFileSync(filePath, imageBuffer);

    let youtubeUploaded = false;
    if (uploadToYouTube && !itemId.startsWith("dl_") && !itemId.startsWith("clipper_")) {
      const session = await getServerSession(getAuthOptions());
      const { youtube } = await getAuthenticatedYouTubeClient({
        channelId,
        fallbackAccessToken: session?.accessToken,
      });

      await youtube.thumbnails.set({
        videoId: itemId,
        media: {
          mimeType: "image/jpeg",
          body: Readable.from(imageBuffer),
        },
      });
      youtubeUploaded = true;
    }

    return NextResponse.json({
      success: true,
      thumbnailUrl: `/api/pipeline/media?source=thumbnails&file=${encodeURIComponent(
        safeFile
      )}&t=${Date.now()}`,
      youtubeUploaded,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to save or upload thumbnail";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}


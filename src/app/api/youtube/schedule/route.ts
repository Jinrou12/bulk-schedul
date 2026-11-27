import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { youtube_v3 } from "googleapis";
import { getAuthenticatedYouTubeClient } from "@/lib/channel-vault";

type VideoUpdatePayload = {
  id: string;
  publishAt?: string | null;
  privacyStatus?: "private" | "unlisted" | "public";
  madeForKids?: boolean;
  title?: string;
  description?: string;
  tags?: string[];
  categoryId?: string;
};

export async function POST(request: NextRequest) {
  const session = await getServerSession(getAuthOptions());

  try {
    const body = await request.json();
    const videos: VideoUpdatePayload[] = body?.videos;
    const channelId: string | undefined = body?.channelId;

    if (!videos || !Array.isArray(videos) || videos.length === 0) {
      return NextResponse.json(
        { error: "Invalid payload: videos array is required" },
        { status: 400 }
      );
    }

    const { youtube } = await getAuthenticatedYouTubeClient({
      channelId,
      fallbackAccessToken: session?.accessToken,
    });

    const results: Array<{
      id: string;
      status: number;
      privacyStatus?: string;
      publishAt?: string | null;
    }> = [];
    const errors: Array<{ id: string; error: string }> = [];

    for (const video of videos) {
      if (!video.id) {
        errors.push({ id: "unknown", error: "Missing video id" });
        continue;
      }

      const hasScheduleTime = Boolean(video.publishAt);
      const hasMetadataUpdate =
        video.title !== undefined ||
        video.description !== undefined ||
        video.tags !== undefined;

      if (hasScheduleTime && video.publishAt) {
        const scheduledDate = new Date(video.publishAt);
        if (isNaN(scheduledDate.getTime())) {
          errors.push({ id: video.id, error: "Invalid publishAt ISO timestamp" });
          continue;
        }
        if (scheduledDate.getTime() <= Date.now()) {
          errors.push({
            id: video.id,
            error: "Scheduled publish time must be in the future",
          });
          continue;
        }
      }

      try {
        const parts: string[] = ["status"];
        const requestBody: youtube_v3.Schema$Video = {
          id: video.id,
          status: {},
        };

        if (hasScheduleTime && video.publishAt) {
          requestBody.status!.privacyStatus = "private";
          requestBody.status!.publishAt = new Date(video.publishAt).toISOString();
        } else if (video.privacyStatus) {
          requestBody.status!.privacyStatus = video.privacyStatus;
        } else {
          requestBody.status!.privacyStatus = "private";
        }

        if (typeof video.madeForKids === "boolean") {
          requestBody.status!.selfDeclaredMadeForKids = video.madeForKids;
        }

        if (hasMetadataUpdate) {
          parts.push("snippet");
          let currentTitle = video.title;
          let currentDescription = video.description;
          let currentTags = video.tags;
          let currentCategoryId = video.categoryId || "22";

          if (
            currentTitle === undefined ||
            currentDescription === undefined ||
            !video.categoryId
          ) {
            const existing = await youtube.videos.list({
              part: ["snippet"],
              id: [video.id],
            });
            const existingSnippet = existing.data.items?.[0]?.snippet;
            if (existingSnippet) {
              if (currentTitle === undefined)
                currentTitle = existingSnippet.title || "Untitled";
              if (currentDescription === undefined)
                currentDescription = existingSnippet.description || "";
              if (currentTags === undefined)
                currentTags = existingSnippet.tags || [];
              if (!video.categoryId && existingSnippet.categoryId) {
                currentCategoryId = existingSnippet.categoryId;
              }
            }
          }

          requestBody.snippet = {
            title: (currentTitle || "Untitled").slice(0, 100),
            description: currentDescription ?? "",
            tags: currentTags,
            categoryId: currentCategoryId,
          };
        }

        const response = await youtube.videos.update({
          part: parts,
          requestBody,
        });

        results.push({
          id: video.id,
          status: response.status,
          privacyStatus:
            response.data.status?.privacyStatus ||
            requestBody.status?.privacyStatus ||
            undefined,
          publishAt: response.data.status?.publishAt || null,
        });
      } catch (updateError: unknown) {
        const message =
          updateError instanceof Error
            ? updateError.message
            : "Failed to update video";
        console.error(`Error updating video ${video.id}:`, message);
        errors.push({ id: video.id, error: message });
      }
    }

    return NextResponse.json({
      results,
      errors,
      summary: {
        total: videos.length,
        succeeded: results.length,
        failed: errors.length,
      },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Internal server error";
    console.error("Error in schedule API:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

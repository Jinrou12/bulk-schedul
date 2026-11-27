import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { getAuthenticatedYouTubeClient } from "@/lib/channel-vault";

function parseIsoDuration(isoDuration?: string | null): {
  seconds: number;
  formatted: string;
} {
  if (!isoDuration) return { seconds: 0, formatted: "0:00" };
  const match = isoDuration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return { seconds: 0, formatted: "0:00" };

  const hours = parseInt(match[1] || "0", 10);
  const minutes = parseInt(match[2] || "0", 10);
  const seconds = parseInt(match[3] || "0", 10);
  const totalSeconds = hours * 3600 + minutes * 60 + seconds;

  const pad = (n: number) => n.toString().padStart(2, "0");
  const formatted =
    hours > 0
      ? `${hours}:${pad(minutes)}:${pad(seconds)}`
      : `${minutes}:${pad(seconds)}`;

  return { seconds: totalSeconds, formatted };
}

export async function GET(request: NextRequest) {
  const session = await getServerSession(getAuthOptions());
  const { searchParams } = new URL(request.url);
  const channelId = searchParams.get("channelId");
  let playlistId = searchParams.get("playlistId");
  const initialPageToken = searchParams.get("pageToken") || undefined;
  const privacyFilter = searchParams.get("privacy") || "all";
  const maxPages = Math.min(Math.max(Number(searchParams.get("maxPages") || "2"), 1), 4);

  try {
    const { youtube, channel } = await getAuthenticatedYouTubeClient({
      channelId,
      fallbackAccessToken: session?.accessToken,
    });

    if (!playlistId && channel?.uploadsPlaylistId) {
      playlistId = channel.uploadsPlaylistId;
    }

    if (!playlistId) {
      const chRes = await youtube.channels.list({
        part: ["contentDetails"],
        mine: true,
      });
      playlistId =
        chRes.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads || null;
    }

    if (!playlistId) {
      return NextResponse.json({ error: "playlistId is required" }, { status: 400 });
    }

    const collectedVideos = [];
    let currentPageToken: string | undefined = initialPageToken;
    let totalResults = 0;

    for (let page = 0; page < maxPages; page++) {
      const playlistResponse = await youtube.playlistItems.list({
        part: ["contentDetails"],
        playlistId,
        maxResults: 50,
        pageToken: currentPageToken,
      });

      if (page === 0) {
        totalResults = playlistResponse.data.pageInfo?.totalResults || 0;
      }

      const items = playlistResponse.data.items || [];
      if (items.length === 0) {
        currentPageToken = undefined;
        break;
      }

      const videoIds = items
        .map((item) => item.contentDetails?.videoId)
        .filter(Boolean) as string[];

      if (videoIds.length > 0) {
        const videosResponse = await youtube.videos.list({
          part: ["snippet", "status", "contentDetails", "statistics"],
          id: videoIds,
        });

        const videoItems = videosResponse.data.items || [];
        for (const video of videoItems) {
          const privacyStatus = (video.status?.privacyStatus || "private") as
            | "private"
            | "unlisted"
            | "public";

          if (privacyFilter !== "all" && privacyStatus !== privacyFilter) {
            continue;
          }

          const durationInfo = parseIsoDuration(video.contentDetails?.duration);
          collectedVideos.push({
            id: video.id || "",
            title: video.snippet?.title || "Untitled",
            description: video.snippet?.description || "",
            tags: video.snippet?.tags || [],
            categoryId: video.snippet?.categoryId || "22",
            thumbnailUrl:
              video.snippet?.thumbnails?.high?.url ||
              video.snippet?.thumbnails?.medium?.url ||
              video.snippet?.thumbnails?.default?.url ||
              "",
            publishedAt: video.snippet?.publishedAt || "",
            publishAt: video.status?.publishAt || undefined,
            privacyStatus,
            madeForKids: Boolean(
              video.status?.selfDeclaredMadeForKids ?? video.status?.madeForKids
            ),
            uploadStatus: video.status?.uploadStatus || "processed",
            durationSeconds: durationInfo.seconds,
            durationFormatted: durationInfo.formatted,
            isShort: durationInfo.seconds > 0 && durationInfo.seconds <= 60,
            viewCount: Number(video.statistics?.viewCount || 0),
            likeCount: Number(video.statistics?.likeCount || 0),
            commentCount: Number(video.statistics?.commentCount || 0),
          });
        }
      }

      currentPageToken = playlistResponse.data.nextPageToken || undefined;
      if (!currentPageToken) {
        break;
      }
    }

    return NextResponse.json({
      videos: collectedVideos,
      nextPageToken: currentPageToken || null,
      totalResults,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to fetch videos";
    console.error("Error fetching videos:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { google } from "googleapis";

export async function GET() {
  const session = await getServerSession(getAuthOptions());

  if (!session || !session.accessToken) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.error === "RefreshAccessTokenError") {
    return NextResponse.json(
      { error: "Your Google session expired. Please sign out and sign in again." },
      { status: 401 }
    );
  }

  try {
    const oauth2Client = new google.auth.OAuth2();
    oauth2Client.setCredentials({ access_token: session.accessToken });

    const youtube = google.youtube({ version: "v3", auth: oauth2Client });

    const response = await youtube.channels.list({
      part: ["snippet", "contentDetails", "statistics"],
      mine: true,
    });

    if (!response.data.items || response.data.items.length === 0) {
      return NextResponse.json(
        { error: "No YouTube channel found on this Google account." },
        { status: 404 }
      );
    }

    const channel = response.data.items[0];
    const uploadsPlaylistId = channel.contentDetails?.relatedPlaylists?.uploads;

    return NextResponse.json({
      id: channel.id || "",
      title: channel.snippet?.title || "My YouTube Channel",
      customUrl: channel.snippet?.customUrl || "",
      thumbnailUrl:
        channel.snippet?.thumbnails?.medium?.url ||
        channel.snippet?.thumbnails?.default?.url ||
        "",
      uploadsPlaylistId,
      subscriberCount: Number(channel.statistics?.subscriberCount || 0),
      videoCount: Number(channel.statistics?.videoCount || 0),
      viewCount: Number(channel.statistics?.viewCount || 0),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to fetch channel";
    console.error("Error fetching channel:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

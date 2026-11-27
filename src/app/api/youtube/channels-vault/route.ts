import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { getAuthOptions } from "@/lib/auth";
import { google } from "googleapis";
import {
  readChannelVault,
  upsertChannelInVault,
  removeChannelFromVault,
} from "@/lib/channel-vault";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getServerSession(getAuthOptions());
  let vault = readChannelVault();

  // If user has an active NextAuth session, ensure their channel is synced into the vault
  if (session?.accessToken && session.error !== "RefreshAccessTokenError") {
    try {
      const oauth2Client = new google.auth.OAuth2();
      oauth2Client.setCredentials({ access_token: session.accessToken });
      const youtube = google.youtube({ version: "v3", auth: oauth2Client });

      const response = await youtube.channels.list({
        part: ["snippet", "contentDetails", "statistics"],
        mine: true,
      });

      const ch = response.data.items?.[0];
      if (ch && ch.id) {
        vault = upsertChannelInVault({
          id: ch.id,
          title: ch.snippet?.title || "My YouTube Channel",
          customUrl: ch.snippet?.customUrl || "",
          thumbnailUrl:
            ch.snippet?.thumbnails?.medium?.url ||
            ch.snippet?.thumbnails?.default?.url ||
            "",
          uploadsPlaylistId:
            ch.contentDetails?.relatedPlaylists?.uploads || "",
          subscriberCount: Number(ch.statistics?.subscriberCount || 0),
          videoCount: Number(ch.statistics?.videoCount || 0),
          viewCount: Number(ch.statistics?.viewCount || 0),
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
          accessTokenExpires: session.accessTokenExpires,
          accountEmail: session.user?.email || undefined,
          updatedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error("Channel vault auto-sync warning:", err);
    }
  }

  // Strip raw tokens before sending to client
  const safeChannels = vault.map((c) => ({
    id: c.id,
    title: c.title,
    customUrl: c.customUrl,
    thumbnailUrl: c.thumbnailUrl,
    uploadsPlaylistId: c.uploadsPlaylistId,
    subscriberCount: c.subscriberCount,
    videoCount: c.videoCount,
    viewCount: c.viewCount,
    accountEmail: c.accountEmail,
    updatedAt: c.updatedAt,
  }));

  return NextResponse.json({ channels: safeChannels });
}

export async function DELETE(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const channelId = searchParams.get("channelId");
  if (!channelId) {
    return NextResponse.json({ error: "channelId is required" }, { status: 400 });
  }
  const remaining = removeChannelFromVault(channelId).map((c) => ({
    id: c.id,
    title: c.title,
    customUrl: c.customUrl,
    thumbnailUrl: c.thumbnailUrl,
    uploadsPlaylistId: c.uploadsPlaylistId,
    subscriberCount: c.subscriberCount,
    videoCount: c.videoCount,
    viewCount: c.viewCount,
  }));
  return NextResponse.json({ channels: remaining });
}


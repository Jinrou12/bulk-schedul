import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { google } from 'googleapis';

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);

  if (!session || !session.accessToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const playlistId = searchParams.get('playlistId');

  if (!playlistId) {
    return NextResponse.json({ error: 'playlistId is required' }, { status: 400 });
  }

  try {
    const oauth2Client = new google.auth.OAuth2();
    oauth2Client.setCredentials({ access_token: session.accessToken });

    const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

    // Fetch playlist items (videos in the uploads playlist)
    const playlistResponse = await youtube.playlistItems.list({
      part: ['contentDetails'],
      playlistId,
      maxResults: 50, // Get up to 50 recent uploads
    });

    if (!playlistResponse.data.items || playlistResponse.data.items.length === 0) {
      return NextResponse.json({ videos: [] });
    }

    const videoIds = playlistResponse.data.items
      .map(item => item.contentDetails?.videoId)
      .filter(Boolean) as string[];

    // Fetch video details to get status and snippet
    const videosResponse = await youtube.videos.list({
      part: ['snippet', 'status'],
      id: videoIds,
    });

    if (!videosResponse.data.items) {
      return NextResponse.json({ videos: [] });
    }

    // Filter for private videos (drafts are usually private)
    const privateVideos = videosResponse.data.items.filter(
      video => video.status?.privacyStatus === 'private'
    );

    const formattedVideos = privateVideos.map(video => ({
      id: video.id || '',
      title: video.snippet?.title || 'Untitled',
      thumbnailUrl: video.snippet?.thumbnails?.medium?.url || video.snippet?.thumbnails?.default?.url || '',
      publishedAt: video.snippet?.publishedAt || '',
      publishAt: video.status?.publishAt || undefined, // if already scheduled
    }));

    return NextResponse.json({ videos: formattedVideos });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('Error fetching videos:', message);
    return NextResponse.json({ error: 'Failed to fetch videos' }, { status: 500 });
  }
}


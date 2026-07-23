import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { google } from 'googleapis';

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);

  if (!session || !session.accessToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { videos } = await request.json();

    if (!videos || !Array.isArray(videos) || videos.length === 0) {
      return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
    }

    const oauth2Client = new google.auth.OAuth2();
    oauth2Client.setCredentials({ access_token: session.accessToken });
    const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

    const results = [];
    const errors = [];

    // Process sequentially to avoid rate limits or partial batch failures
    for (const video of videos) {
      if (!video.id || !video.publishAt) {
        errors.push({ id: video.id, error: 'Missing id or publishAt' });
        continue;
      }

      try {
        const response = await youtube.videos.update({
          part: ['status'],
          requestBody: {
            id: video.id,
            status: {
              privacyStatus: 'private',
              publishAt: video.publishAt, // MUST be an ISO 8601 formatted string
            },
          },
        });
        results.push({ id: video.id, status: response.status });
      } catch (updateError: unknown) {
        const message = updateError instanceof Error ? updateError.message : 'Failed to update video status';
        console.error(`Error updating video ${video.id}:`, message);
        errors.push({ id: video.id, error: message });
      }
    }

    return NextResponse.json({ results, errors });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    console.error('Error in schedule API:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}


import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { google } from 'googleapis';

export async function GET() {
  const session = await getServerSession(authOptions);

  if (!session || !session.accessToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const oauth2Client = new google.auth.OAuth2();
    oauth2Client.setCredentials({ access_token: session.accessToken });

    const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

    const response = await youtube.channels.list({
      part: ['contentDetails'],
      mine: true,
    });

    if (!response.data.items || response.data.items.length === 0) {
      return NextResponse.json({ error: 'No channel found' }, { status: 404 });
    }

    const uploadsPlaylistId = response.data.items[0].contentDetails?.relatedPlaylists?.uploads;

    return NextResponse.json({ uploadsPlaylistId });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('Error fetching channel:', message);
    return NextResponse.json({ error: 'Failed to fetch channel' }, { status: 500 });
  }
}


'use client';

import { useSession, signIn, signOut } from 'next-auth/react';
import { useState, useEffect, useCallback } from 'react';
import Image from 'next/image';

type Video = {
  id: string;
  title: string;
  thumbnailUrl: string;
  publishedAt: string;
  publishAt?: string;
};

// Helper to convert ISO string to datetime-local value (YYYY-MM-DDTHH:mm)
function isoToLocalDatetime(isoString: string): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return '';
  const tzOffset = date.getTimezoneOffset() * 60000;
  const localISOTime = new Date(date.getTime() - tzOffset).toISOString().slice(0, 16);
  return localISOTime;
}

export default function Home() {
  const { data: session, status } = useSession();
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedVideos, setSelectedVideos] = useState<Record<string, string>>({}); // id -> publishAt
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchVideos = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // 1. Get Channel Uploads Playlist
      const channelRes = await fetch('/api/youtube/channel');
      const channelData = await channelRes.json();
      
      if (!channelRes.ok) throw new Error(channelData.error || 'Failed to fetch channel');
      
      // 2. Get Videos
      const videosRes = await fetch(`/api/youtube/videos?playlistId=${channelData.uploadsPlaylistId}`);
      const videosData = await videosRes.json();
      
      if (!videosRes.ok) throw new Error(videosData.error || 'Failed to fetch videos');
      
      setVideos(videosData.videos || []);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'An error occurred';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const accessToken = session?.accessToken;

  useEffect(() => {
    if (accessToken) {
      // Fetch async without synchronous setState call in body
      const timer = setTimeout(() => {
        fetchVideos();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [accessToken, fetchVideos]);


  const handleDateChange = (id: string, dateStr: string) => {
    setSelectedVideos(prev => {
      const updated = { ...prev };
      if (!dateStr) {
        delete updated[id];
      } else {
        const dateObj = new Date(dateStr);
        if (!isNaN(dateObj.getTime())) {
          updated[id] = dateObj.toISOString();
        }
      }
      return updated;
    });
  };

  const handleBulkSchedule = async () => {
    const payload = Object.entries(selectedVideos).map(([id, publishAt]) => ({
      id,
      publishAt
    }));

    if (payload.length === 0) return;

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/youtube/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videos: payload }),
      });
      const data = await res.json();
      
      if (!res.ok) throw new Error(data.error || 'Failed to schedule videos');
      
      if (data.errors && data.errors.length > 0) {
        const errorMsg = data.errors.map((e: { id: string; error: string }) => `${e.id}: ${e.error}`).join('\n');
        alert(`Some videos failed to schedule:\n${errorMsg}`);
      } else {
        alert('Videos scheduled successfully!');
      }

      setSelectedVideos({});
      fetchVideos(); // Refresh list
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'An error occurred';
      alert(`Error: ${message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (status === 'loading') {
    return <div className="container" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>Loading...</div>;
  }

  if (status === 'unauthenticated' || !session) {
    return (
      <div className="container" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '100vh', textAlign: 'center' }}>
        <div className="glass-card animate-fade-in" style={{ maxWidth: '400px', width: '100%' }}>
          <h1 style={{ marginBottom: '1rem', fontSize: '2rem', fontWeight: 700 }}>YouTube Draft Scheduler</h1>
          <p style={{ marginBottom: '2rem', color: 'rgba(255,255,255,0.7)' }}>Manage and bulk-schedule your private YouTube videos seamlessly.</p>
          <button className="btn btn-primary" onClick={() => signIn('google')} style={{ width: '100%', padding: '12px' }}>
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="container animate-fade-in" style={{ paddingBottom: '100px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
        <h2>Welcome, {session.user?.name}</h2>
        <button className="btn btn-danger" onClick={() => signOut()}>Sign Out</button>
      </div>

      <div style={{ marginBottom: '2rem' }}>
        <h1 style={{ fontSize: '2.5rem', fontWeight: 800, marginBottom: '0.5rem' }}>Your Drafts</h1>
        <p style={{ color: 'rgba(255,255,255,0.7)' }}>Select a date and time for the videos you want to schedule.</p>
      </div>

      {error && <div className="glass-card" style={{ backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid var(--danger)', marginBottom: '2rem' }}>{error}</div>}

      {loading ? (
        <p>Loading your private videos...</p>
      ) : videos.length === 0 ? (
        <div className="glass-card" style={{ textAlign: 'center', padding: '3rem' }}>
          <h3>No private videos found.</h3>
          <p style={{ color: 'rgba(255,255,255,0.7)', marginTop: '0.5rem' }}>Upload some videos as private to schedule them here.</p>
        </div>
      ) : (
        <div className="grid-layout">
          {videos.map(video => (
            <div key={video.id} className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {video.thumbnailUrl ? (
                <Image 
                  src={video.thumbnailUrl} 
                  alt={video.title} 
                  width={320}
                  height={180}
                  unoptimized
                  style={{ width: '100%', height: 'auto', borderRadius: '8px', aspectRatio: '16/9', objectFit: 'cover' }}
                />
              ) : (
                <div style={{ width: '100%', height: '180px', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  No Thumbnail
                </div>
              )}
              <h3 style={{ fontSize: '1.1rem', fontWeight: 600, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {video.title}
              </h3>
              
              <div style={{ marginTop: 'auto' }}>
                <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.9rem', color: 'rgba(255,255,255,0.8)' }}>
                  Schedule Publish Time:
                </label>
                <input 
                  type="datetime-local" 
                  className="input-field"
                  value={selectedVideos[video.id] ? isoToLocalDatetime(selectedVideos[video.id]) : ''}
                  onChange={(e) => handleDateChange(video.id, e.target.value)}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Floating Action Bar */}
      {Object.keys(selectedVideos).length > 0 && (
        <div 
          className="glass-panel animate-fade-in" 
          style={{ 
            position: 'fixed', 
            bottom: '24px', 
            left: '50%', 
            transform: 'translateX(-50%)', 
            padding: '16px 24px', 
            display: 'flex', 
            alignItems: 'center', 
            gap: '24px',
            zIndex: 100
          }}
        >
          <span style={{ fontWeight: 600 }}>{Object.keys(selectedVideos).length} videos selected</span>
          <button 
            className="btn btn-primary" 
            onClick={handleBulkSchedule}
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Scheduling...' : 'Bulk Schedule'}
          </button>
        </div>
      )}
    </div>
  );
}


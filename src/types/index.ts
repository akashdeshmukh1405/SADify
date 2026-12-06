export type UserRole = 'admin' | 'user';
export type UserApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface UserProfile {
  id: string;
  email: string;
  mobile_number: string;
  display_name: string;
  role: UserRole;
  status: UserApprovalStatus;
  is_active: boolean;
  must_change_password?: boolean;
  password_reset_requested_at?: string | null;
  temp_password_expires_at?: string | null;
  created_at?: string;
}

export type PasswordResetStatus = 'pending' | 'approved' | 'completed' | 'declined' | 'expired';

export interface PasswordResetRequest {
  id: string;
  user_id: string;
  submitted_identifier: string;
  status: PasswordResetStatus;
  temp_password_expires_at: string | null;
  requested_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  completed_at: string | null;
  admin_note: string | null;
  requester_name?: string;
  requester_email?: string;
  requester_mobile?: string;
}

export const SONG_LANGUAGES = [
  'Marathi',
  'Hindi',
  'Gujarati',
  'English',
  'Punjabi',
  'South Indian',
  'Other',
] as const;

export const SONG_GENRES = [
  'Romantic',
  'Sad',
  'Party',
  'Lo-Fi',
  'Devotional',
  'Pop',
  'Classical',
  'General',
] as const;

export interface Song {
  id: string;
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
  duration_seconds: number;
  audio_r2_key: string;
  cover_r2_key: string | null;
  file_size_bytes: number;
  cover_size_bytes?: number;
  file_hash: string;
  import_metadata?: { mood?: string; embeddedLanguage?: string; embeddedMood?: string; classification?: { languageManual?: boolean; moodManual?: boolean }; artists: string[]; albumArtist: string; year?: number; track?: number; disc?: number; bitrate?: number; format: string };
  created_at: string;
  /** Optional transient stream URL used for browser/native playback resolution */
  stream_url?: string;
  /** Optional transient cover image URL */
  cover_url?: string;
  /** Optional accent gradient for placeholder artwork */
  artwork_gradient?: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string | null;
  owner_id: string;
  cover_r2_key: string | null;
  song_ids: string[];
  song_count?: number;
  songs?: Song[];
  created_at: string;
  updated_at?: string;
}

export interface StorageStats {
  total_songs: number;
  max_songs: number;
  total_bytes: number;
  quota_bytes: number;
  usage_percentage?: number;
  is_warning?: boolean;
  total_users?: number;
  active_users?: number;
  total_playlists?: number;
}

export type RepeatMode = 'off' | 'all' | 'one';

export type SongRequestStatus = 'pending' | 'added' | 'declined';

export interface SongRequest {
  id: string;
  user_id: string;
  song_title: string;
  artist_name: string | null;
  language: string;
  user_note: string | null;
  status: SongRequestStatus;
  expected_by: string;
  created_at: string;
  resolved_at: string | null;
  requester_name?: string;
  requester_email?: string;
  requester_mobile?: string;
}

export interface UploadRequestPrefill {
  requestId: string;
  songTitle: string;
  artistName: string;
  language: string;
}

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface PlaybackState {
  status: PlaybackStatus;
  isPlaying: boolean;
  isBuffering?: boolean;
  currentSong: Song | null;
  currentIndex: number;
  queue: Song[];
  originalQueue?: Song[];
  positionSeconds: number;
  durationSeconds: number;
  shuffle: boolean;
  repeat: RepeatMode;
  errorMessage?: string | null;
}

export type DownloadStatus = 'idle' | 'queued' | 'downloading' | 'downloaded' | 'failed';

export interface DownloadedSongRecord {
  userId: string;
  song: Song;
  fileHash: string;
  audioSizeBytes: number;
  coverSizeBytes: number;
  totalBytes: number;
  downloadedAt: string;
  /** Native Android private app storage path */
  audioPath?: string;
  /** Native Android private file:// URI */
  audioUri?: string;
  /** Native Android private cover path */
  coverPath?: string | null;
  /** Native Android private file:// cover URI */
  coverUri?: string | null;
  /** Storage engine used */
  storageBackend: 'android-private' | 'web-indexeddb';
}

export interface DownloadTaskProgress {
  status: DownloadStatus;
  progressPct: number;
  errorMessage?: string;
}

export type ScreenName =
  | 'SplashScreen'
  | 'LoginScreen'
  | 'HomeDashboard'
  | 'SearchScreen'
  | 'AllSongsScreen'
  | 'FavoritesScreen'
  | 'PlaylistsScreen'
  | 'DownloadsScreen'
  | 'ProfileScreen'
  | 'AdminDashboard'
  | 'UploadSongsScreen'
  | 'FullPlayerModal';

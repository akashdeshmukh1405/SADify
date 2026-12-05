import type { Playlist, Song, StorageStats, UserProfile } from '../types';

export const MAX_AUTHORIZED_USERS = 100;
export const MAX_SONGS_LIMIT = 5000;
export const STORAGE_QUOTA_BYTES = Math.round(9.8 * 1024 * 1024 * 1024); // 9.80 GB
export const BASE_MOCK_STORAGE_BYTES = 0;
export const BASE_MOCK_SONG_COUNT = 0;

export const ADMIN_BOOTSTRAP_EMAIL = 'deshmukhakash137@gmail.com';
export const ADMIN_BOOTSTRAP_MOBILE = '7498538728';

export const DEMO_CREDENTIALS: Record<string, string> = {};

export const INITIAL_MOCK_USERS: UserProfile[] = [
  {
    id: 'user-akash',
    email: 'deshmukhakash137@gmail.com',
    mobile_number: '7498538728',
    display_name: 'Akash Deshmukh',
    role: 'admin',
    status: 'approved',
    is_active: true,
    created_at: '2026-01-10T09:00:00.000Z',
  },
];

export const INITIAL_MOCK_SONGS: Song[] = [];

export const INITIAL_MOCK_FAVORITES: Record<string, string[]> = {};

export const INITIAL_MOCK_PLAYLISTS: Playlist[] = [];

export const INITIAL_STORAGE_STATS: StorageStats = {
  total_songs: 0,
  max_songs: MAX_SONGS_LIMIT,
  total_bytes: 0,
  quota_bytes: STORAGE_QUOTA_BYTES,
  usage_percentage: 0,
  is_warning: false,
  total_users: INITIAL_MOCK_USERS.length,
  active_users: INITIAL_MOCK_USERS.filter((u) => u.is_active && u.status === 'approved').length,
  total_playlists: 0,
};

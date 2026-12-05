import { CheckCircle2, Clock, MessageSquarePlus, Send, Sparkles, WifiOff } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useLibrary } from '../../context/LibraryContext';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';

const REQUEST_LANGUAGES = [
  'Marathi',
  'Hindi',
  'Gujarati',
  'English',
  'Punjabi',
  'Other',
] as const;

interface RequestSongBoxProps {
  initialTitle?: string;
  defaultLanguage?: string | null;
  collapsible?: boolean;
}

export function RequestSongBox({
  initialTitle = '',
  defaultLanguage = 'Hindi',
  collapsible = false,
}: RequestSongBoxProps) {
  const { submitSongRequest } = useLibrary();
  const { isOffline } = useNetworkStatus();

  const resolvedDefaultLang =
    defaultLanguage && REQUEST_LANGUAGES.includes(defaultLanguage as (typeof REQUEST_LANGUAGES)[number])
      ? defaultLanguage
      : 'Hindi';

  const [expanded, setExpanded] = useState(!collapsible);
  const [songTitle, setSongTitle] = useState(initialTitle);
  const [titleEdited, setTitleEdited] = useState(false);
  const [artistName, setArtistName] = useState('');
  const [language, setLanguage] = useState<string>(resolvedDefaultLang);
  const [userNote, setUserNote] = useState('Admin plz add this song');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successTitle, setSuccessTitle] = useState<string | null>(null);

  useEffect(() => {
    if (!titleEdited) {
      setSongTitle(initialTitle);
    }
  }, [initialTitle, titleEdited]);

  useEffect(() => {
    if (
      defaultLanguage &&
      REQUEST_LANGUAGES.includes(defaultLanguage as (typeof REQUEST_LANGUAGES)[number])
    ) {
      setLanguage(defaultLanguage);
    }
  }, [defaultLanguage]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!songTitle.trim()) {
      setErrorMsg('Please enter the song name.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setSuccessTitle(null);

    try {
      const created = await submitSongRequest({
        songTitle: songTitle.trim(),
        artistName: artistName.trim(),
        language,
        userNote: userNote.trim(),
      });
      setSuccessTitle(created.song_title);
      setSongTitle('');
      setArtistName('');
      setUserNote('Admin plz add this song');
      setTitleEdited(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send song request.');
    } finally {
      setSubmitting(false);
    }
  };

  if (collapsible && !expanded) {
    return (
      <div className="rounded-3xl border border-white/10 bg-bg-elevated p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-text-primary">
              Can&apos;t find a song? Request Admin
            </p>
            <p className="mt-0.5 text-xs text-text-muted">
              Ask Akash to add any missing Marathi, Hindi, Gujarati, English, or Punjabi track.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-2xl bg-[#10B981] px-4 text-xs font-semibold text-[#0B0D12] transition-opacity hover:opacity-90"
          >
            <MessageSquarePlus className="h-4 w-4" />
            Request a Song
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="space-y-3.5 rounded-3xl border border-accent-primary/25 bg-bg-elevated p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-text-primary">
              Can&apos;t find a song? Request Admin
            </h2>
            <p className="text-xs text-text-muted">
              Send the song details directly to Akash&apos;s Admin queue
            </p>
          </div>
        </div>
        {collapsible && (
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="min-h-[36px] rounded-xl px-2.5 text-xs font-medium text-text-muted hover:bg-bg-surface hover:text-text-primary"
          >
            Hide
          </button>
        )}
      </div>

      {isOffline && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
          <span>Offline mode — reconnect to the internet to submit song requests.</span>
        </div>
      )}

      {errorMsg && (
        <p
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          {errorMsg}
        </p>
      )}

      {successTitle && (
        <div className="flex items-center gap-2 rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 py-2.5 text-xs text-accent-primary">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>
            Requested <strong>&ldquo;{successTitle}&rdquo;</strong> — Akash will review it shortly!
          </span>
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="sadify-req-title"
              className="mb-1 block text-xs font-medium text-text-muted"
            >
              Song Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="sadify-req-title"
              type="text"
              required
              value={songTitle}
              onChange={(e) => {
                setTitleEdited(true);
                setSongTitle(e.target.value);
              }}
              placeholder="e.g. Zingaat or Kesariya"
              className="h-11 w-full rounded-xl border border-white/10 bg-bg-primary px-3.5 text-sm text-text-primary placeholder:text-text-muted/60 focus:border-accent-primary/60 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="sadify-req-artist"
              className="mb-1 block text-xs font-medium text-text-muted"
            >
              Singer / Movie / Artist (optional)
            </label>
            <input
              id="sadify-req-artist"
              type="text"
              value={artistName}
              onChange={(e) => setArtistName(e.target.value)}
              placeholder="e.g. Ajay-Atul / Sairat"
              className="h-11 w-full rounded-xl border border-white/10 bg-bg-primary px-3.5 text-sm text-text-primary placeholder:text-text-muted/60 focus:border-accent-primary/60 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <div>
            <label
              htmlFor="sadify-req-language"
              className="mb-1 block text-xs font-medium text-text-muted"
            >
              Language
            </label>
            <select
              id="sadify-req-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="h-11 w-full rounded-xl border border-white/10 bg-bg-primary px-3 text-sm text-text-primary focus:border-accent-primary/60 focus:outline-none"
            >
              {REQUEST_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="sadify-req-note"
              className="mb-1 block text-xs font-medium text-text-muted"
            >
              Message to Admin
            </label>
            <input
              id="sadify-req-note"
              type="text"
              value={userNote}
              onChange={(e) => setUserNote(e.target.value)}
              placeholder="Admin plz add this song"
              className="h-11 w-full rounded-xl border border-white/10 bg-bg-primary px-3.5 text-sm text-text-primary placeholder:text-text-muted/60 focus:border-accent-primary/60 focus:outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isOffline || submitting || !songTitle.trim()}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-[#10B981] px-4 text-sm font-semibold text-[#0B0D12] transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
          {isOffline ? 'Reconnect to Request Song' : submitting ? 'Sending Request...' : 'Send Song Request'}
        </button>

        <p className="flex items-center justify-center gap-1.5 rounded-xl bg-bg-primary/70 px-3 py-2 text-center text-[11px] font-medium text-text-muted">
          <Clock className="h-3.5 w-3.5 shrink-0 text-accent-primary" />
          Admin (Akash) reviews requests and adds songs within 4 days.
        </p>
      </form>
    </section>
  );
}

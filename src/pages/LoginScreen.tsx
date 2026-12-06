import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Phone,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNavigation } from '../context/NavigationContext';

type AuthTab = 'login' | 'register';

export function LoginScreen() {
  const {
    user,
    mustChangePassword,
    login,
    register,
    requestAdminPasswordReset,
    completeMandatoryPasswordChange,
    logout,
    authError,
    clearAuthError,
  } = useAuth();
  const { replace } = useNavigation();

  const [activeTab, setActiveTab] = useState<AuthTab>('login');

  // Password Login state
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Admin-assisted Forgot Password state
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetSubmitted, setResetSubmitted] = useState(false);

  // Mandatory Password Change state (after logging in with Admin temporary password)
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  // Register state (Name, Email, Mobile Number, Password, Confirm Password -> Pending Approval)
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [registerSuccess, setRegisterSuccess] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const switchTab = (tab: AuthTab) => {
    setActiveTab(tab);
    setForgotOpen(false);
    setResetSubmitted(false);
    setError(null);
    setNotice(null);
    clearAuthError();
    if (tab === 'login') {
      setRegisterSuccess(false);
    }
  };

  const handlePasswordLoginSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    clearAuthError();
    setSubmitting(true);

    const result = await login(identifier, loginPassword);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error ?? 'Unable to sign in.');
      return;
    }

    // If user signed in with a temporary password, AppRouter keeps them on LoginScreen
    // and renders the Mandatory Password Change prompt until completed.
    replace('HomeDashboard');
  };

  const handleRequestAdminReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    clearAuthError();
    setSubmitting(true);

    const result = await requestAdminPasswordReset(resetIdentifier);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error ?? 'Unable to submit reset request.');
      return;
    }

    setResetSubmitted(true);
    setNotice(
      'If an approved active account matches those details, Akash (Admin) has been notified in the Admin Dashboard. Sign in using the temporary password shared by Akash.'
    );
  };

  const handleMandatoryPasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (newPassword !== confirmNewPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    const result = await completeMandatoryPasswordChange(currentPassword, newPassword, confirmNewPassword);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error ?? 'Unable to update password.');
      return;
    }

    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    replace('HomeDashboard');
  };

  const handleRegisterSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    clearAuthError();

    if (regPassword !== regConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    const result = await register({
      fullName,
      email: regEmail,
      mobileNumber,
      password: regPassword,
      confirmPassword: regConfirmPassword,
    });
    setSubmitting(false);

    if (!result.ok) {
      setError(result.error ?? 'Registration failed.');
      return;
    }

    setFullName('');
    setRegEmail('');
    setMobileNumber('');
    setRegPassword('');
    setRegConfirmPassword('');
    setRegisterSuccess(true);
  };

  const displayError = error || authError;

  // Mandatory Password Change screen (blocks app access until temporary password is replaced)
  if (user && mustChangePassword) {
    return (
      <div className="flex min-h-full flex-col justify-center bg-bg-primary px-5 py-8 pb-safe">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-6 flex flex-col items-center text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/30 bg-bg-elevated text-amber-300 shadow-glow">
              <KeyRound className="h-7 w-7" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-text-primary">
              Set Your New Password
            </h1>
            <p className="mt-1 text-xs text-text-muted">
              Your account ({user.email}) is using a temporary password. Choose a permanent password
              to continue.
            </p>
          </div>

          <div className="rounded-3xl border border-white/5 bg-bg-elevated p-5 shadow-xl">
            <form onSubmit={(e) => void handleMandatoryPasswordSubmit(e)} className="space-y-4">
              <div>
                <label htmlFor="sadify-current-password" className="mb-1.5 block text-xs font-medium text-text-muted">
                  Current temporary password
                </label>
                <input
                  id="sadify-current-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="min-h-[46px] w-full rounded-xl border border-white/10 bg-bg-primary px-3.5 text-sm text-text-primary"
                />
              </div>
              <div>
                <label
                  htmlFor="sadify-mandatory-new-password"
                  className="mb-1.5 block text-xs font-medium text-text-muted"
                >
                  New Password (min 6 characters)
                </label>
                <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                  <Lock className="h-4 w-4 shrink-0 text-text-muted" />
                  <input
                    id="sadify-mandatory-new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={6}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new password"
                    className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-text-muted hover:text-text-primary"
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="sadify-mandatory-confirm-password"
                  className="mb-1.5 block text-xs font-medium text-text-muted"
                >
                  Confirm New Password
                </label>
                <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-text-muted" />
                  <input
                    id="sadify-mandatory-confirm-password"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={6}
                    required
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                  />
                </div>
              </div>

              {displayError && (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
                >
                  {displayError}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] w-full rounded-2xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? 'Saving Password...' : 'Save New Password & Continue'}
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => void logout()}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl border border-white/10 bg-bg-primary px-4 text-xs font-medium text-text-muted hover:text-text-primary disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col justify-center bg-bg-primary px-5 py-8 pb-safe">
      <div className="mx-auto w-full max-w-sm">
        {/* Brand Header */}
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-accent-primary/25 bg-bg-elevated shadow-glow">
            <svg viewBox="0 0 64 64" className="h-8 w-8" fill="none" aria-hidden="true">
              <rect x="10" y="26" width="5" height="12" rx="2.5" fill="#6366F1" />
              <rect x="19" y="18" width="5" height="28" rx="2.5" fill="#10B981" />
              <rect x="28" y="11" width="5" height="42" rx="2.5" fill="#10B981" />
              <rect x="37" y="16" width="5" height="32" rx="2.5" fill="#34D399" />
              <rect x="46" y="24" width="5" height="16" rx="2.5" fill="#6366F1" />
            </svg>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight md:text-5xl text-text-primary">Welcome to SADify</h1>
          <p className="mt-1 text-xs text-text-muted">Your Music. Your People. Your Vibe.</p>
        </div>

        {/* Segmented Login / Register Toggle */}
        <div
          role="tablist"
          aria-label="Authentication mode"
          className="mb-4 grid grid-cols-2 gap-1.5 rounded-2xl border border-white/5 bg-bg-elevated p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'login'}
            onClick={() => switchTab('login')}
            className={`min-h-[44px] rounded-xl text-xs font-semibold transition-colors ${
              activeTab === 'login'
                ? 'bg-accent-primary text-bg-primary shadow-sm'
                : 'text-text-muted hover:text-text-primary'
            }`}
          >
            Login
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'register'}
            onClick={() => switchTab('register')}
            className={`min-h-[44px] rounded-xl text-xs font-semibold transition-colors ${
              activeTab === 'register'
                ? 'bg-accent-primary text-bg-primary shadow-sm'
                : 'text-text-muted hover:text-text-primary'
            }`}
          >
            Register
          </button>
        </div>

        {/* Auth Card */}
        <div className="rounded-3xl border border-white/5 bg-bg-elevated p-5 shadow-xl">
          {activeTab === 'login' ? (
            forgotOpen ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setForgotOpen(false);
                      setResetSubmitted(false);
                      setError(null);
                      setNotice(null);
                    }}
                    aria-label="Back to Login"
                    className="flex h-10 w-10 items-center justify-center rounded-xl bg-bg-primary text-text-muted hover:text-text-primary"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <div>
                    <h2 className="text-base font-bold text-text-primary">
                      Admin-Assisted Password Reset
                    </h2>
                    <p className="text-[11px] text-text-muted">
                      Request a temporary password from Akash
                    </p>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/5 bg-bg-primary p-3 text-xs leading-relaxed text-text-muted">
                  1. Enter your registered Email ID or Mobile Number below.
                  <br />
                  2. Akash (Admin) will verify your identity personally before issuing a temporary
                  password (valid for 2 hours).
                  <br />
                  3. Sign in with the temporary password — you will immediately set your own new
                  password.
                  <br />
                  <span className="mt-1 inline-block text-[11px] text-text-muted/80">
                    Requests are rate-limited to prevent duplicate submissions.
                  </span>
                </div>

                {notice && (
                  <p className="rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 py-2 text-xs text-accent-primary">
                    {notice}
                  </p>
                )}

                {!resetSubmitted ? (
                  <form onSubmit={(e) => void handleRequestAdminReset(e)} className="space-y-4">
                    <div>
                      <label
                        htmlFor="sadify-reset-identifier"
                        className="mb-1.5 block text-xs font-medium text-text-muted"
                      >
                        Email ID or Mobile Number
                      </label>
                      <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                        <Mail className="h-4 w-4 shrink-0 text-text-muted" />
                        <input
                          id="sadify-reset-identifier"
                          type="text"
                          required
                          value={resetIdentifier}
                          onChange={(e) => setResetIdentifier(e.target.value)}
                          placeholder="Email ID or 10-digit mobile"
                          className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                        />
                      </div>
                    </div>

                    {displayError && (
                      <p
                        role="alert"
                        className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
                      >
                        {displayError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="min-h-[48px] w-full rounded-2xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {submitting ? 'Submitting...' : 'Notify Admin for Temporary Password'}
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setForgotOpen(false);
                      setResetSubmitted(false);
                      setNotice(null);
                      setError(null);
                    }}
                    className="min-h-[46px] w-full rounded-2xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary transition-opacity hover:opacity-90"
                  >
                    Back to Password Login
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={(e) => void handlePasswordLoginSubmit(e)} className="space-y-4">
                {notice && (
                  <p className="rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 py-2 text-xs text-accent-primary">
                    {notice}
                  </p>
                )}

                <div>
                  <label
                    htmlFor="sadify-identifier"
                    className="mb-1.5 block text-xs font-medium text-text-muted"
                  >
                    Email ID or Mobile Number
                  </label>
                  <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                    <Mail className="h-4 w-4 shrink-0 text-text-muted" />
                    <input
                      id="sadify-identifier"
                      type="text"
                      autoComplete="username"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="Email ID or 10-digit mobile"
                      className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="sadify-login-password"
                    className="mb-1.5 block text-xs font-medium text-text-muted"
                  >
                    Password
                  </label>
                  <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                    <Lock className="h-4 w-4 shrink-0 text-text-muted" />
                    <input
                      id="sadify-login-password"
                      type={showLoginPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((prev) => !prev)}
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-text-muted hover:text-text-primary"
                    >
                      {showLoginPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  <div className="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setNotice(null);
                        setResetIdentifier(identifier);
                        setResetSubmitted(false);
                        setForgotOpen(true);
                      }}
                      className="py-1 text-xs font-medium text-accent-primary hover:underline"
                    >
                      Forgot Password?
                    </button>
                  </div>
                </div>

                {displayError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
                  >
                    {displayError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[48px] w-full rounded-2xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {submitting ? 'Signing in...' : 'Sign In'}
                </button>
              </form>
            )
          ) : registerSuccess ? (
            <div className="space-y-4 py-2 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base font-bold text-text-primary">
                  Registration Submitted — Pending Approval
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-text-muted">
                  Your account has been sent to Admin (Akash) for approval. Only approved and active
                  members can sign in.
                </p>
              </div>
              <button
                type="button"
                onClick={() => switchTab('login')}
                className="min-h-[46px] w-full rounded-2xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary transition-opacity hover:opacity-90"
              >
                Back to Login
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleRegisterSubmit(e)} className="space-y-3.5">
              <div>
                <label
                  htmlFor="sadify-full-name"
                  className="mb-1.5 block text-xs font-medium text-text-muted"
                >
                  Full Name
                </label>
                <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                  <User className="h-4 w-4 shrink-0 text-text-muted" />
                  <input
                    id="sadify-full-name"
                    type="text"
                    autoComplete="name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your full name"
                    className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="sadify-reg-email"
                  className="mb-1.5 block text-xs font-medium text-text-muted"
                >
                  Email ID
                </label>
                <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                  <Mail className="h-4 w-4 shrink-0 text-text-muted" />
                  <input
                    id="sadify-reg-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="sadify-reg-mobile"
                  className="mb-1.5 block text-xs font-medium text-text-muted"
                >
                  Mobile Number (10 digits)
                </label>
                <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                  <Phone className="h-4 w-4 shrink-0 text-text-muted" />
                  <input
                    id="sadify-reg-mobile"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="10-digit mobile number"
                    className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="sadify-reg-password"
                  className="mb-1.5 block text-xs font-medium text-text-muted"
                >
                  Password (min 6 characters)
                </label>
                <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                  <Lock className="h-4 w-4 shrink-0 text-text-muted" />
                  <input
                    id="sadify-reg-password"
                    type={showRegPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={6}
                    required
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Create a password"
                    className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegPassword((prev) => !prev)}
                    aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-text-muted hover:text-text-primary"
                  >
                    {showRegPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="sadify-reg-confirm-password"
                  className="mb-1.5 block text-xs font-medium text-text-muted"
                >
                  Confirm Password
                </label>
                <div className="flex min-h-[46px] items-center gap-2.5 rounded-xl border border-white/10 bg-bg-primary px-3.5 focus-within:border-accent-primary/60">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-text-muted" />
                  <input
                    id="sadify-reg-confirm-password"
                    type={showRegPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={6}
                    required
                    value={regConfirmPassword}
                    onChange={(e) => setRegConfirmPassword(e.target.value)}
                    placeholder="Re-enter your password"
                    className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/50 focus:outline-none"
                  />
                </div>
              </div>

              {displayError && (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
                >
                  {displayError}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] w-full rounded-2xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? 'Submitting Registration...' : 'Create Account'}
              </button>

              <p className="text-center text-[11px] leading-relaxed text-text-muted">
                New accounts start in pending status until approved by Akash. Only login, playback
                duration, and device platform are recorded (never GPS, contacts, or messages).
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

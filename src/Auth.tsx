import {lazy, Suspense, useEffect, useState} from 'react';
import {
  api,
  clearOtpChallenge,
  configured,
  loadOtpChallenge,
  persistVerifiedSession,
  saveOtpChallenge,
  signIn,
  wantsTrustedDevice
} from './api';
import {BrandMark} from './BrandMark';
import {ArrowRightIcon} from './icons';
import {ThemeToggle} from './ThemeToggle';
import type {Profile} from './types';

const Globe = lazy(() => import('./Globe'));

export function Login({onSuccess}: {onSuccess: () => Promise<void>}) {
  const [kind, setKind] = useState<'owner' | 'client'>('owner');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  return (
    <main className="login-page">
      <section className="login-story">
        <Suspense
          fallback={
            <div className="interactive-globe-container globe-fallback" aria-hidden="true" style={{pointerEvents: 'none'}}>
              <img className="login-earth-video" src="/earth-rotating-poster.jpg" alt="" />
            </div>
          }
        >
          <Globe />
        </Suspense>
        <div className="login-story-content">
          <a className="brand" href="/">
            <BrandMark size={32} className="login-story-logo" />
            <span>Velmurugan <b>Capital</b></span>
          </a>
          <div className="login-story-hero">
            <p className="eyebrow">CAPITAL & CONFIDENCE</p>
            <h1>
              Creating Wealth.<br />
              <em>Defining Legacies.</em>
            </h1>
            <p>Secure records for your business. Clear balances for the people who trust you.</p>
          </div>
        </div>
      </section>
      <section className="login-side">
        <div className="login-card">
          <div className="login-card-top">
            <span className="mini-mark is-logo">
              <BrandMark size={20} />
            </span>
            <ThemeToggle compact scope="auth" />
          </div>
          <h2>Welcome back.</h2>
          <p className="muted">Sign in to your finance workspace.</p>
          <div className="segments" aria-label="Account type" role="group">
            <button
              type="button"
              className={kind === 'owner' ? 'active' : ''}
              aria-pressed={kind === 'owner'}
              onClick={() => {
                setKind('owner');
                setError('');
              }}
            >
              Financer
            </button>
            <button
              type="button"
              className={kind === 'client' ? 'active' : ''}
              aria-pressed={kind === 'client'}
              onClick={() => {
                setKind('client');
                setError('');
              }}
            >
              Client
            </button>
          </div>
          <form
            onSubmit={async e => {
              e.preventDefault();
              const f = e.currentTarget;
              const data = new FormData(f);
              setBusy(true);
              setError('');
              try {
                await signIn(
                  kind,
                  String(data.get('identifier')).trim(),
                  String(data.get('password')),
                  data.has('trustDevice')
                );
                f.reset();
                await onSuccess();
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              {kind === 'owner' ? 'Login email' : 'Customer ID'}
              <input
                name="identifier"
                type={kind === 'owner' ? 'email' : 'text'}
                autoComplete={kind === 'owner' ? 'email' : 'username'}
                defaultValue=""
                placeholder={kind === 'owner' ? 'Enter administrator email' : 'e.g. 26VMC001'}
                required
                maxLength={kind === 'owner' ? 254 : 50}
                key={kind}
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                maxLength={128}
              />
            </label>
            {kind === 'owner' && (
              <label style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
                <input name="trustDevice" type="checkbox" style={{width: 'auto'}} />
                <span>Keep me signed in on this device for 30 days</span>
              </label>
            )}
            <ErrorText message={error} />
            {!configured && (
              <ErrorText message="The application is missing its public Supabase configuration. Contact the owner." />
            )}
            <button className="button primary full" disabled={busy || !configured}>
              <span>{busy ? 'Signing in…' : 'Sign in'}</span>
              {!busy && <ArrowRightIcon size={15} />}
            </button>
          </form>
          <p className="fine">
            {kind === 'owner'
              ? 'Your application password is separate from your Gmail password. A verification code is required after sign-in.'
              : 'Your financer creates your ID and password. For a password reset, contact your financer.'}
          </p>
        </div>
      </section>
    </main>
  );
}

export function VerifyEmail({
  profile,
  onSuccess,
  onLogout
}: {
  profile: Profile;
  onSuccess: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const [stored] = useState(() => loadOtpChallenge(profile.email));
  const [challenge, setChallenge] = useState(() => stored?.challengeId || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(() => Boolean(stored?.challengeId));
  const [cooldownUntil, setCooldownUntil] = useState(() => stored?.cooldownUntil || 0);
  const [cooldown, setCooldown] = useState(() =>
    stored?.cooldownUntil
      ? Math.max(0, Math.ceil((stored.cooldownUntil - Date.now()) / 1000))
      : 0
  );

  useEffect(() => {
    const restored = loadOtpChallenge(profile.email);
    if (restored && restored.challengeId && !challenge) {
      setChallenge(restored.challengeId);
      setSent(true);
      setCooldownUntil(restored.cooldownUntil);
      setCooldown(Math.max(0, Math.ceil((restored.cooldownUntil - Date.now()) / 1000)));
    }
  }, [profile.email, challenge]);

  useEffect(() => {
    if (!cooldownUntil || cooldownUntil <= Date.now()) {
      setCooldown(0);
      return;
    }
    const syncRemaining = () => {
      const remaining = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setCooldown(remaining);
    };
    syncRemaining();
    const timer = setInterval(syncRemaining, 1000);
    return () => clearInterval(timer);
  }, [cooldownUntil]);

  return (
    <main className="center-page">
      <section className="login-card">
        <div className="login-card-top">
          <span className="mini-mark">✓</span>
          <ThemeToggle compact scope="auth" />
        </div>
        <p className="eyebrow">ONE MORE STEP</p>
        <h2>Verify your sign-in.</h2>
        <p className="muted">
          A six-digit code will be sent to <strong>{profile.email}</strong>. Financial records stay
          locked until you verify.
        </p>
        <button
          className="button secondary full"
          disabled={busy || cooldown > 0}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              const r = (await api('send-code')) as {challenge_id: string; expires_in?: number};
              const until = Date.now() + 60 * 1000;
              const expiresAt = Date.now() + (Number(r.expires_in) || 600) * 1000;
              saveOtpChallenge({
                email: profile.email,
                challengeId: r.challenge_id,
                cooldownUntil: until,
                expiresAt
              });
              setChallenge(r.challenge_id);
              setSent(true);
              setCooldownUntil(until);
              setCooldown(60);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy
            ? 'Please wait…'
            : cooldown > 0
            ? `Resend code in ${cooldown}s`
            : sent
            ? 'Send a new code'
            : 'Send verification code'}
        </button>
        {sent && (
          <form
            onSubmit={async e => {
              e.preventDefault();
              setBusy(true);
              setError('');
              try {
                const rawCode = String(new FormData(e.currentTarget).get('code') || '');
                const normalizedCode = rawCode.replace(/\D/g, '').slice(0, 6);
                const trustedDevice = wantsTrustedDevice();
                await api('verify-code', {
                  challenge_id: challenge,
                  code: normalizedCode,
                  trusted_device: trustedDevice
                });
                clearOtpChallenge();
                if (trustedDevice) persistVerifiedSession();
                await onSuccess();
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Verification code
              <input
                name="code"
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                minLength={6}
                maxLength={6}
                required
                onChange={e => {
                  const digits = e.currentTarget.value.replace(/\D/g, '').slice(0, 6);
                  if (e.currentTarget.value !== digits) {
                    e.currentTarget.value = digits;
                  }
                }}
              />
            </label>
            <button className="button primary full" disabled={busy}>
              <span>{busy ? 'Verifying…' : 'Verify and continue'}</span>
              {!busy && <ArrowRightIcon size={15} />}
            </button>
          </form>
        )}
        <ErrorText message={error} />
        <p className="fine">Codes expire in ten minutes and can be used only once.</p>
        <button
          className="text-button"
          onClick={() => {
            clearOtpChallenge();
            void onLogout();
          }}
        >
          ← Sign out
        </button>
      </section>
    </main>
  );
}

export function ErrorText({message}: {message: string}) {
  return message ? (
    <p role="alert" className="error-box">
      {message}
    </p>
  ) : null;
}

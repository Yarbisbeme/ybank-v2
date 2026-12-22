'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useLocale, useTranslations } from 'next-intl';
import { useTheme } from '@teispace/next-themes';
import { AlertCircle } from 'lucide-react';
import { Button, Skeleton } from '@/components/atoms';
import { publicEnv } from '@/shared/config/env';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { signInWithGoogle } from '@/lib/actions/auth';
import { destinationAfterSignIn, googleButtonWidth, hashNonce, randomNonce } from '@/features/auth/google-sign-in';

/** The part of Google Identity Services this button uses. */
interface GoogleIdentity {
  accounts: {
    id: {
      initialize(config: {
        client_id: string;
        nonce: string;
        callback: (response: { credential?: string }) => void;
        ux_mode?: 'popup';
        itp_support?: boolean;
        use_fedcm_for_button?: boolean;
      }): void;
      renderButton(
        parent: HTMLElement,
        options: {
          type: 'standard';
          theme: 'outline' | 'filled_black';
          size: 'large';
          text: 'continue_with' | 'signup_with';
          shape: 'rectangular';
          logo_alignment: 'left';
          width: number;
          locale: string;
        },
      ): void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentity;
  }
}

const SCRIPT_URL = 'https://accounts.google.com/gsi/client';
/** Past this, the person gets the usual button instead of waiting for Google (G3). */
const LOAD_TIMEOUT_MS = 5000;

const RENDER_TIMEOUT_MS = 3000;
/** Resizing fires every frame; Google's button is redrawn once the width settles. */
const REDRAW_DELAY_MS = 150;

let scriptLoad: Promise<GoogleIdentity> | null = null;

/** Google's button is drawn as an element inside the slot (an iframe for the real one). */
function waitForGoogleFrame(slot: HTMLElement, timeoutMs: number): Promise<boolean> {
  if (slot.childElementCount > 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (slot.childElementCount > 0) {
        observer.disconnect();
        window.clearTimeout(timer);
        resolve(true);
      }
    });
    const timer = window.setTimeout(() => {
      observer.disconnect();
      resolve(slot.childElementCount > 0);
    }, timeoutMs);
    observer.observe(slot, { childList: true, subtree: true });
  });
}

function loadGoogleIdentity(): Promise<GoogleIdentity> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  scriptLoad ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.google?.accounts?.id ? resolve(window.google) : reject(new Error('gsi')));
    script.onerror = () => {
      scriptLoad = null;
      script.remove();
      reject(new Error('gsi'));
    };
    document.head.appendChild(script);
  });
  return scriptLoad;
}

type Status = 'loading' | 'ready' | 'fallback' | 'busy';

/**
 * "Continuar con Google". Google's own button returns an ID token to this page, so Google's
 * account chooser names this site instead of Supabase's domain; Supabase checks the token and
 * its one-time nonce (signInWithIdToken). Without a client id, or when Google does not load
 * (offline, blocked), it is the usual redirect button: there is always a way in.
 */
export function GoogleSignInButton({ mode }: { mode: 'signIn' | 'signUp' }) {
  const t = useTranslations('auth');
  const locale = useLocale();
  const { resolvedTheme } = useTheme();
  const clientId = publicEnv.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const slot = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>(clientId ? 'loading' : 'fallback');
  const [failed, setFailed] = useState(false);
  // Each render of Google's button gets a fresh nonce: a failed attempt never reuses one.
  const [attempt, setAttempt] = useState(0);
  // Google draws its button at a fixed width, so it is drawn again when the column changes
  // (rotation, a window resized): otherwise it keeps the width of the first draw (audit P1).
  const draw = useRef<((width: number) => void) | null>(null);
  const drawnWidth = useRef(0);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) setStatus((s) => (s === 'loading' ? 'fallback' : s));
    }, LOAD_TIMEOUT_MS);

    (async () => {
      try {
        const google = await loadGoogleIdentity();
        const nonce = randomNonce();
        const hashed = await hashNonce(nonce);
        if (cancelled || !slot.current) return;

        google.accounts.id.initialize({
          client_id: clientId,
          nonce: hashed,
          ux_mode: 'popup',
          itp_support: true,
          use_fedcm_for_button: true,
          callback: async ({ credential }) => {
            if (!credential) return;
            setStatus('busy');
            setFailed(false);
            const supabase = getSupabaseBrowserClient();
            const { data, error } = await supabase.auth.signInWithIdToken({
              provider: 'google',
              token: credential,
              nonce,
            });
            if (error || !data.user) {
              setFailed(true);
              setStatus('loading');
              setAttempt((n) => n + 1);
              return;
            }
            // The session exists now: whatever happens next, the person gets in. The destination
            // is read here (own profile, RLS) instead of through a Server Action, which the proxy
            // redirected and left this button spinning (prod, 2026-12-08). A full page load
            // brings the new session cookies to the server.
            let destination = '/dashboard';
            try {
              const { data: profile } = await supabase
                .from('profiles')
                .select('onboarding_completed')
                .eq('id', data.user.id)
                .single();
              destination = destinationAfterSignIn(profile?.onboarding_completed);
            } catch {
              // keep /dashboard
            }
            window.location.assign(destination);
          },
        });
        draw.current = (width: number) => {
          if (!slot.current) return;
          drawnWidth.current = width;
          slot.current.replaceChildren();
          google.accounts.id.renderButton(slot.current, {
            type: 'standard',
            theme: resolvedTheme === 'dark' ? 'filled_black' : 'outline',
            size: 'large',
            text: mode === 'signUp' ? 'signup_with' : 'continue_with',
            shape: 'rectangular',
            logo_alignment: 'left',
            width,
            locale,
          });
        };
        draw.current(googleButtonWidth(slot.current.parentElement?.clientWidth ?? 0));
        window.clearTimeout(timer);
        setStatus('ready');
        // Google can load and still draw nothing (a site not authorized for the client id): then
        // the usual button, never an empty gap.
        const drawn = await waitForGoogleFrame(slot.current, RENDER_TIMEOUT_MS);
        if (!cancelled && !drawn) setStatus('fallback');
      } catch {
        if (!cancelled) setStatus('fallback');
      }
    })();

    return () => {
      cancelled = true;
      draw.current = null;
      window.clearTimeout(timer);
    };
  }, [clientId, resolvedTheme, locale, mode, attempt]);

  useEffect(() => {
    if (status !== 'ready') return;
    const column = slot.current?.parentElement;
    if (!column || typeof ResizeObserver === 'undefined') return;
    let pending = 0;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(pending);
      pending = window.setTimeout(() => {
        const width = googleButtonWidth(column.clientWidth);
        if (width !== drawnWidth.current) draw.current?.(width);
      }, REDRAW_DELAY_MS);
    });
    observer.observe(column);
    return () => {
      window.clearTimeout(pending);
      observer.disconnect();
    };
  }, [status]);

  const error = failed ? (
    <p role="alert" data-testid="google-sign-in-error" className="flex items-start gap-2 small text-debit">
      <AlertCircle size={16} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span>{t('google.failed')}</span>
    </p>
  ) : null;

  if (status === 'fallback') {
    return (
      <div data-testid="google-sign-in" className="flex flex-col gap-3">
        <form action={signInWithGoogle}>
          <Button
            type="submit"
            data-testid="google-sign-in-fallback"
            variant="secondary"
            size="lg"
            fullWidth
            leftIcon={<Image src="/icons/google.svg" width={18} height={18} alt="" aria-hidden="true" />}
          >
            {t(`${mode}.google`)}
          </Button>
        </form>
        {error}
      </div>
    );
  }

  return (
    <div data-testid="google-sign-in" className="flex flex-col gap-3">
      {status === 'busy' ? (
        <Button variant="secondary" size="lg" fullWidth loading loadingLabel={t('signIn.loading')}>
          {t(`${mode}.google`)}
        </Button>
      ) : null}
      {status === 'loading' ? <Skeleton variant="tile" label={t('google.loading')} /> : null}
      {/* Google draws its button here; it stays mounted so a retry can draw it again. It keeps the
          48 px of the placeholder and the other buttons, so nothing below moves when it arrives. */}
      <div
        ref={slot}
        data-testid="google-sign-in-slot"
        className={status === 'ready' ? 'flex min-h-12 items-center justify-center' : 'hidden'}
      />
      {error}
    </div>
  );
}

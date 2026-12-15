import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, getRedirectResult, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

/**
 * Installed iPhone/iPad app (home-screen PWA): popups open outside the app and never return,
 * so sign-in uses a redirect. Safari blocks the cross-site storage a redirect via
 * *.firebaseapp.com needs, so in that mode the app's own host serves /__/auth/* (proxied
 * to Firebase by the hosting routes) and becomes the authDomain.
 */
export const isStandaloneApp =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

const onDeployedHost = typeof window !== 'undefined' && /\.vercel\.app$|^reelduel\./.test(window.location.hostname);

const app = getApps().length
  ? getApp()
  : initializeApp(
      isStandaloneApp && onDeployedHost ? { ...firebaseConfig, authDomain: window.location.host } : firebaseConfig
    );
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () =>
  isStandaloneApp && onDeployedHost
    ? signInWithRedirect(auth, googleAuthProvider)
    : signInWithPopup(auth, googleAuthProvider);

/** Completes a redirect sign-in after the app reloads; errors are returned, not thrown. */
export async function completeRedirectSignIn(): Promise<string | null> {
  if (!isStandaloneApp) return null;
  try {
    await getRedirectResult(auth);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'Sign-in failed';
  }
}
export const logOut = () => signOut(auth);

export async function getAuthHeaders(): Promise<HeadersInit> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
  };
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

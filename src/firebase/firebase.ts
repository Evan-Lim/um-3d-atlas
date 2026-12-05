import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  getAuth,
  getRedirectResult,
  signInAnonymously,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type AuthError,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const ADMIN_EMAIL = 'hyevanlim0183@gmail.com';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export interface FirebaseAuthIssue {
  code: string;
  message: string;
  isIframePopupBlocked: boolean;
  unauthorizedDomain: string | null;
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function classifyAuthIssue(err: unknown): FirebaseAuthIssue | null {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as Partial<AuthError>).code || '')
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return null;
  }

  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return {
      code,
      message: `Domain "${host}" is not authorized in Firebase Authentication yet.`,
      isIframePopupBlocked: false,
      unauthorizedDomain: host,
    };
  }

  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    /popup-blocked|cross-origin|sandbox/i.test(rawMessage)
  ) {
    const inIframe = isEmbeddedIframe();
    return {
      code: code || 'auth/popup-blocked',
      message: inIframe
        ? 'Your browser or preview frame blocked the Google sign-in popup.'
        : 'Browser blocked the Google sign-in popup. Allow popups for this site and try again.',
      isIframePopupBlocked: inIframe,
      unauthorizedDomain: null,
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      message: 'Network error while contacting Google sign-in. Check your connection.',
      isIframePopupBlocked: false,
      unauthorizedDomain: null,
    };
  }

  if (code === 'auth/admin-restricted-operation' || code === 'auth/operation-not-allowed') {
    return {
      code,
      message: 'Anonymous guest sign-in is not enabled in Firebase Authentication yet.',
      isIframePopupBlocked: false,
      unauthorizedDomain: null,
    };
  }

  return {
    code: code || 'auth/unknown',
    message: rawMessage || 'Could not open Google sign-in screen.',
    isIframePopupBlocked: false,
    unauthorizedDomain: null,
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isGoogleSignedInUser(user: User | null | undefined): boolean {
  return Boolean(user && !user.isAnonymous && user.emailVerified);
}

export function isAtlasAdminUser(user: User | null | undefined): boolean {
  if (!user || user.isAnonymous || !user.emailVerified || !user.email) return false;
  return user.email.toLowerCase() === ADMIN_EMAIL;
}

/**
 * Ensures any visitor can submit campus reports, unverified places, or votes
 * using a persistent Firebase Anonymous Auth session without signing in with Google.
 */
export async function ensureContributorAuth(): Promise<User> {
  if (auth.currentUser) {
    return auth.currentUser;
  }
  try {
    const credential = await signInAnonymously(auth);
    return credential.user;
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as Partial<AuthError>).code || '')
        : '';
    if (code === 'auth/admin-restricted-operation' || code === 'auth/operation-not-allowed') {
      throw new Error(
        'Enable the Anonymous sign-in provider in Firebase Authentication to allow posting without Google sign-in.',
      );
    }
    throw err;
  }
}

/**
 * Initiates Google sign-in synchronously inside the user click gesture.
 * Falls back to redirect sign-in on top-level windows when popups are blocked.
 */
export async function signInWithGoogleAccount(): Promise<User | null> {
  try {
    const result = await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
    return result.user;
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as Partial<AuthError>).code || '')
        : '';
    if (
      !isEmbeddedIframe() &&
      (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
    ) {
      await signInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
      return null;
    }
    throw err;
  }
}

export async function completeGoogleRedirectSignIn(): Promise<User | null> {
  if (isEmbeddedIframe()) return null;
  try {
    const res = await getRedirectResult(auth, browserPopupRedirectResolver);
    return res?.user ?? null;
  } catch {
    return null;
  }
}

export async function signOutAccount(): Promise<void> {
  await signOut(auth);
}

let connectionTested = false;
export async function testFirestoreConnection(): Promise<boolean> {
  if (connectionTested) return true;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied on /test/connection still proves live reachability to Firestore server.
    return true;
  }
}

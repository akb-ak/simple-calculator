import { createContext, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged, signInWithPopup, signOut,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendPasswordResetEmail, sendEmailVerification, updateProfile,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase.js';
import { primeCrewCache, clearCrewCache } from '../lib/social.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

/**
 * Sign-in, all of it through Firebase Auth.
 *
 * Email + password exists for pupils whose school Google account is blocked
 * from outside apps, or who don't have one. It is still entirely Firebase:
 * hashing, storage, reset emails, verification and brute-force limits all
 * happen on Google's side. This app never sees or stores a password and has no
 * authentication code of its own to get wrong. The Pi and the database rules
 * only ever trust a Firebase-signed token, whichever way the pupil signed in.
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // Firebase updates the signed-in user in place (a new display name, a newly
  // verified email) without firing onAuthStateChanged, so nothing downstream
  // would notice. Bumping this re-renders every consumer.
  const [, setRevision] = useState(0);
  const refresh = () => setRevision((r) => r + 1);

  useEffect(() => onAuthStateChanged(auth, (u) => {
    // The crew cache is persisted (Trello #493) and holds other students'
    // names, photos and scores. Seed it for whoever is signing in, and wipe it
    // on sign-out so a shared school machine keeps nothing for the last
    // person. primeCrewCache also clears first when the uid changes, so
    // switching accounts in the same tab never shows the previous one's crew.
    if (u?.uid) primeCrewCache(u.uid); else clearCrewCache();
    setUser(u);
    setLoading(false);
  }), []);

  const value = {
    user,
    loading,
    signIn: () => signInWithPopup(auth, googleProvider),

    emailSignIn: (email, password) =>
      signInWithEmailAndPassword(auth, String(email).trim(), password),

    emailSignUp: async (name, email, password) => {
      const cred = await createUserWithEmailAndPassword(auth, String(email).trim(), password);
      const displayName = String(name || '').trim();
      if (displayName) await updateProfile(cred.user, { displayName });
      // Best effort: a verification email that fails to send shouldn't undo a
      // sign-up that worked. The banner offers a resend.
      sendEmailVerification(cred.user).catch(() => {});
      refresh();
      return cred.user;
    },

    resetPassword: (email) => sendPasswordResetEmail(auth, String(email).trim()),

    resendVerification: () =>
      (auth.currentUser ? sendEmailVerification(auth.currentUser) : Promise.resolve()),

    // After the pupil clicks the link in their inbox: pull the fresh state.
    reloadUser: async () => {
      if (!auth.currentUser) return false;
      await auth.currentUser.reload();
      refresh();
      return auth.currentUser.emailVerified;
    },

    logout: () => signOut(auth),
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

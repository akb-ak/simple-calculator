import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { initializeFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Force long-polling instead of the streaming WebChannel. The streaming
// `/Listen` and `/Write` channel requests are frequently blocked or mangled by
// ad blockers, privacy extensions and corporate proxies (seen as
// `ERR_BLOCKED_BY_CLIENT` or `400 Bad Request` on `.../Write/channel`), which
// makes writes hang or fail. Forcing long-polling (rather than auto-detect,
// which can mis-detect and still break) uses ordinary POSTs those tools leave
// alone. Slightly less efficient, but reliable on hostile networks.
export const db = initializeFirestore(app, {
  experimentalForceLongPolling: true,
});

export const googleProvider = new GoogleAuthProvider();

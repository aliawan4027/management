import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

// Firebase web configuration is public by design. Firestore access is restricted
// by firestore.rules and Firebase Authentication, not by hiding this config.
const firebaseConfig = {
  apiKey: 'AIzaSyCIRXmTb9B9OoorGajCKFMW9ZcYjGO9i5OU',
  authDomain: 'management-cc447.firebaseapp.com',
  projectId: 'management-cc447',
  storageBucket: 'management-cc447.firebasestorage.app',
  messagingSenderId: '464786990837',
  appId: '1:464786990837:web:d277eb0d4cdc73331cc7bc',
  measurementId: 'G-D6339EYHN4',
};

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);

// The dashboard keeps its familiar username form. Firebase Auth uses this
// internal email identity for the shared BaseGride account.
export const FIREBASE_LOGIN_EMAIL = 'basegride@management-cc447.firebaseapp.com';
export const WORKSPACE_ID = 'preciseway-engineering';

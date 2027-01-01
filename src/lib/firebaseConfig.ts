const isLiveCustomDomain =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'www.teamworkspace.site' ||
    window.location.hostname === 'teamworkspace.site');

export const firebaseConfig = {
  apiKey: 'AIzaSyCX-b3GsvJxzK6oXx8PjYPVon5uVYxsPPE',
  authDomain: isLiveCustomDomain
    ? window.location.hostname
    : 'email-usage-checker---tracker.firebaseapp.com',
  projectId: 'email-usage-checker---tracker',
  storageBucket: 'email-usage-checker---tracker.firebasestorage.app',
  messagingSenderId: '626082888721',
  appId: '1:626082888721:web:4731879b3d386c148845b0',
  measurementId: 'G-CF2GZQJMRM',
};

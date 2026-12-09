import React from 'react';
export function NavIcon({ name }) {
  const paths = { today:'M3 11 12 3l9 8M5 10v11h5v-6h4v6h5V10', todo:'m4 6 2 2 4-4M13 6h7M4 13h4M13 13h7M4 20h4M13 20h7', calendar:'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16', email:'M3 5h18v14H3zM3 5l9 7 9-7', chat:'M4 4h16v12H9l-5 4z', projects:'M3 6h7l2 2h9v13H3z', settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2', collapse:'m14 6-6 6 6 6', expand:'m9 6 6 6-6 6' };
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] || paths.chat}/></svg>;
}


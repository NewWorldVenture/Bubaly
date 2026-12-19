'use client';

// Marks the page as a chat screen while a Family OS chat is open. On a phone the
// app's floating buttons (the assistant orb and quick capture) sit over the
// right end of a chat's composer, where Send is, so app/globals.css hides them
// below lg while this is mounted and lets a focused composer rest just above
// the bottom tabs.
import { useEffect } from 'react';

export function ChatScreen() {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.chatScreen = '';
    return () => { delete root.dataset.chatScreen; };
  }, []);
  return null;
}

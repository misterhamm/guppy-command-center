import React from 'react';
import { useStore } from '../../state/store.jsx';
export default function AskGuppyButton({ reference, onAttach }) {
  const { guppy } = useStore();
  return <button type="button" className="ask-guppy" aria-label={`Ask GUPPI about this ${reference.type === 'event' ? 'event' : reference.type}`} onClick={event => { event.stopPropagation(); guppy.openChat(reference); onAttach?.(); }}>Ask GUPPI</button>;
}

import { create } from 'zustand';

interface InboxState {
  isOpen: boolean;
  openInbox: () => void;
  closeInbox: () => void;
}

/** Global drawer state for the YBank Buzón (pending bank emails and confirmations). */
export const useInboxStore = create<InboxState>((set) => ({
  isOpen: false,
  openInbox: () => set({ isOpen: true }),
  closeInbox: () => set({ isOpen: false }),
}));

import { create } from 'zustand';

interface InboxState {
  isOpen: boolean;
  openInbox: () => void;
  closeInbox: () => void;
  /** Emails the person said are another movement: not asked again, and recorded apart. */
  another: Record<string, true>;
  markAnother: (emailId: string) => void;
  /** The account the person chose for an email that names none we know: the search uses it. */
  accountFor: Record<string, string>;
  /** The email the Buzón opens on. */
  focusId: string | null;
  clearFocus: () => void;
  /** «Do I already have it?» again for that email, with the account chosen. */
  askAgain: (emailId: string, accountId: string | null) => void;
  /**
   * Back from the form a receipt opened: the Buzón opens on that receipt. If it was saved it has
   * left the queue, so the Buzón shows the one after it, or «todo al día» when none is left.
   */
  reopenAt: (emailId: string) => void;
}

/** Global drawer state for the YBank Buzón (pending bank emails and confirmations). */
export const useInboxStore = create<InboxState>((set) => ({
  isOpen: false,
  openInbox: () => set({ isOpen: true }),
  closeInbox: () => set({ isOpen: false }),
  another: {},
  markAnother: (emailId) => set((s) => ({ another: { ...s.another, [emailId]: true } })),
  accountFor: {},
  focusId: null,
  clearFocus: () => set({ focusId: null }),
  askAgain: (emailId, accountId) =>
    set((s) => {
      const another = { ...s.another };
      delete another[emailId];
      return { another, focusId: emailId, accountFor: accountId ? { ...s.accountFor, [emailId]: accountId } : s.accountFor };
    }),
  reopenAt: (emailId) => set({ isOpen: true, focusId: emailId }),
}));

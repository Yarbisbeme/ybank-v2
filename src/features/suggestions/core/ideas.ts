/**
 * "Ideas y mejoras": the rules every client needs to draw a card the same way (web now, mobile
 * later). Pure: no Next, React or Supabase. The database decides what is allowed
 * (migration 20261213100000_suggestions); this only reads what it returns.
 */

export const IDEA_KINDS = ['idea', 'improvement', 'problem'] as const
export type IdeaKind = (typeof IDEA_KINDS)[number]

/** The five stages punched on the card's stub, in order. */
export const IDEA_STAGES = ['new', 'reviewing', 'planned', 'in_progress', 'done'] as const
export type IdeaStage = (typeof IDEA_STAGES)[number]
export type IdeaStatus = IdeaStage | 'declined'

/**
 * Where a card is read from: the author's deck or the admin's workshop. An admin who hands in a
 * card sits in each seat in turn, so the seat (not who owns the card) decides the voice of a note.
 */
export type IdeaSeat = 'author' | 'workshop'

export const IDEA_TITLE_MIN = 3
export const IDEA_TITLE_MAX = 120
export const IDEA_BODY_MAX = 2000
export const IDEA_NOTE_MAX = 2000
export const IDEAS_PER_DAY = 5

export interface Idea {
  id: string
  kind: IdeaKind
  title: string
  body: string
  status: IdeaStatus
  /** The stage the author last saw on the deck (only in the author's own list). */
  seenStatus: IdeaStatus | null
  declineReason: string | null
  shippedPath: string | null
  /** Notes the reader has not opened yet: the admin's for the author, the author's for the admin. */
  unreadCount: number
  noteCount: number
  /** The author's first name (only in the workshop). */
  authorName: string | null
  createdAt: string
  statusChangedAt: string
}

export interface IdeaNote {
  id: string
  role: 'user' | 'admin' | 'ai'
  authorName: string | null
  isMine: boolean
  internal: boolean
  body: string
  createdAt: string
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)

export const isIdeaKind = (v: unknown): v is IdeaKind => IDEA_KINDS.includes(v as IdeaKind)
export const isIdeaStatus = (v: unknown): v is IdeaStatus =>
  v === 'declined' || IDEA_STAGES.includes(v as IdeaStage)

/** A row of my_suggestions() or admin_list_suggestions(); null when it cannot be drawn. */
export function parseIdeaRow(row: Record<string, unknown> | null | undefined): Idea | null {
  if (!row || !isIdeaKind(row.kind) || !isIdeaStatus(row.status) || !str(row.id)) return null
  return {
    id: str(row.id),
    kind: row.kind,
    title: str(row.title),
    body: str(row.body),
    status: row.status,
    seenStatus: isIdeaStatus(row.seen_status) ? row.seen_status : null,
    declineReason: strOrNull(row.decline_reason),
    shippedPath: safeInAppPath(row.shipped_path),
    unreadCount: num(row.unread_count),
    noteCount: num(row.note_count),
    authorName: strOrNull(row.author_name),
    createdAt: str(row.created_at),
    statusChangedAt: str(row.status_changed_at),
  }
}

export function parseIdeaRows(rows: unknown): Idea[] {
  if (!Array.isArray(rows)) return []
  return rows.map((r) => parseIdeaRow(r as Record<string, unknown>)).filter((i): i is Idea => i !== null)
}

export function parseNoteRows(rows: unknown): IdeaNote[] {
  if (!Array.isArray(rows)) return []
  return rows.flatMap((raw) => {
    const r = raw as Record<string, unknown>
    if (!str(r.id) || (r.author_role !== 'user' && r.author_role !== 'admin' && r.author_role !== 'ai')) return []
    return [{
      id: str(r.id),
      role: r.author_role,
      authorName: strOrNull(r.author_name),
      isMine: r.is_mine === true,
      internal: r.internal === true,
      body: str(r.body),
      createdAt: str(r.created_at),
    }]
  })
}

/**
 * Where "Muéstrame" may go: a path inside the app, never another site. The database checks the
 * same shape; this guards a client that reads an older or altered row.
 */
export function safeInAppPath(v: unknown): string | null {
  if (typeof v !== 'string') return null
  return /^\/[a-z0-9/_-]*(\?[a-z0-9=&_-]*)?$/.test(v) && !v.startsWith('//') ? v : null
}

/** Position on the stub: 0..4, or -1 for a declined card (its stub is cut). */
export function stageIndex(status: IdeaStatus | null | undefined): number {
  return status ? IDEA_STAGES.indexOf(status as IdeaStage) : -1
}

export type HoleState = 'punched' | 'current' | 'open'

export interface StubHole {
  stage: IdeaStage
  state: HoleState
  /** Punched since the author last looked: animates once. */
  fresh: boolean
}

/**
 * The five holes of a card's stub. A hole is punched up to the card's stage; the ones after the
 * stage the author last saw are fresh (the deck animates them once, then marks them seen).
 */
export function stubHoles(status: IdeaStatus, seen: IdeaStatus | null | undefined): StubHole[] {
  const current = stageIndex(status)
  const seenAt = seen === undefined || seen === null ? current : stageIndex(seen)
  return IDEA_STAGES.map((stage, i) => ({
    stage,
    state: i < current || (i === current && status === 'done') ? 'punched' : i === current ? 'current' : 'open',
    fresh: current >= 0 && i > seenAt && i <= current,
  }))
}

/** The stage the workshop stamps next, or null when the card is closed. */
export function nextStage(status: IdeaStatus): IdeaStage | null {
  const i = stageIndex(status)
  return i >= 0 && i < IDEA_STAGES.length - 1 ? IDEA_STAGES[i + 1] : null
}

export const isClosed = (status: IdeaStatus) => status === 'done' || status === 'declined'

/** Only a card nobody has reviewed yet can be pulled back. */
export const canWithdraw = (idea: Pick<Idea, 'status'>) => idea.status === 'new'

export type TitleProblem = 'empty' | 'short' | 'long' | null

/** What to say under the title before asking the database (it checks the same rules). */
export function titleProblem(title: string): TitleProblem {
  const t = title.trim()
  if (t === '') return 'empty'
  if ([...t].length < IDEA_TITLE_MIN) return 'short'
  if ([...t].length > IDEA_TITLE_MAX) return 'long'
  return null
}

/** Deck position after a swipe or a button, wrapping around. */
export function stepIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return 0
  return (((index + delta) % length) + length) % length
}

/** Total of a list's unread notes (the tab's counter). */
export const unreadTotal = (ideas: Pick<Idea, 'unreadCount'>[]) =>
  ideas.reduce((sum, i) => sum + Math.max(0, i.unreadCount), 0)

/**
 * The screens "Muéstrame" can open, for the admin to choose when stamping "En YBank". Labels live
 * in the catalogs (ideas.destinations.<id>).
 */
export const IDEA_DESTINATIONS = [
  { id: 'home', path: '/dashboard' },
  { id: 'accounts', path: '/accounts' },
  { id: 'movements', path: '/transactions' },
  { id: 'settingsCurrency', path: '/settings?tab=currency' },
  { id: 'settingsAppearance', path: '/settings?tab=appearance' },
  { id: 'settingsGoals', path: '/settings?tab=goals' },
  { id: 'settingsEmails', path: '/settings?tab=emails' },
  { id: 'settingsImport', path: '/settings?tab=import' },
  { id: 'settingsProfile', path: '/settings?tab=profile' },
] as const
export type IdeaDestinationId = (typeof IDEA_DESTINATIONS)[number]['id']

export const destinationOf = (path: string | null) => IDEA_DESTINATIONS.find((d) => d.path === path) ?? null

/** The workshop's piles: open cards per kind, oldest first. Closed cards leave the piles. */
export function workshopPiles(ideas: Idea[]): Record<IdeaKind, Idea[]> {
  const piles: Record<IdeaKind, Idea[]> = { idea: [], improvement: [], problem: [] }
  for (const idea of ideas) if (!isClosed(idea.status)) piles[idea.kind].push(idea)
  for (const kind of IDEA_KINDS) piles[kind].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  return piles
}

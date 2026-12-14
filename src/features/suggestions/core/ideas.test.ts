import { describe, expect, it } from 'vitest'
import {
  canWithdraw,
  nextStage,
  parseIdeaRow,
  parseIdeaRows,
  parseNoteRows,
  safeInAppPath,
  stepIndex,
  stubHoles,
  titleProblem,
  unreadTotal,
  workshopPiles,
  type Idea,
} from './ideas'

const row = (over: Record<string, unknown> = {}) => ({
  id: 'a',
  kind: 'improvement',
  title: 'Ver el gasto del mes por semana',
  body: '',
  status: 'planned',
  seen_status: 'new',
  decline_reason: null,
  shipped_path: null,
  unread_count: 1,
  note_count: 2,
  created_at: '2026-12-02T10:00:00Z',
  status_changed_at: '2026-12-04T10:00:00Z',
  ...over,
})

describe('stubHoles', () => {
  it('punches the stages up to the current one and marks the ones since the last visit as fresh', () => {
    const holes = stubHoles('planned', 'new')
    expect(holes.map((h) => h.state)).toEqual(['punched', 'punched', 'current', 'open', 'open'])
    expect(holes.map((h) => h.fresh)).toEqual([false, true, true, false, false])
  })

  it('animates nothing once the stage was seen', () => {
    expect(stubHoles('planned', 'planned').some((h) => h.fresh)).toBe(false)
  })

  it('punches all five when the idea is in YBank', () => {
    expect(stubHoles('done', 'done').every((h) => h.state === 'punched')).toBe(true)
  })

  it('a declined card has no punched stage to animate', () => {
    expect(stubHoles('declined', 'new').some((h) => h.fresh)).toBe(false)
  })

  it('without a seen stage (the workshop) nothing is fresh', () => {
    expect(stubHoles('reviewing', null).some((h) => h.fresh)).toBe(false)
  })
})

describe('stages', () => {
  it('stamps forward one stage and stops at YBank', () => {
    expect(nextStage('new')).toBe('reviewing')
    expect(nextStage('in_progress')).toBe('done')
    expect(nextStage('done')).toBeNull()
    expect(nextStage('declined')).toBeNull()
  })

  it('only a card in Recibida can be withdrawn', () => {
    expect(canWithdraw({ status: 'new' })).toBe(true)
    expect(canWithdraw({ status: 'reviewing' })).toBe(false)
  })
})

describe('titleProblem', () => {
  it('says what is wrong with the title', () => {
    expect(titleProblem('   ')).toBe('empty')
    expect(titleProblem('Ok')).toBe('short')
    expect(titleProblem('Tres')).toBeNull()
    expect(titleProblem('x'.repeat(121))).toBe('long')
  })
})

describe('safeInAppPath', () => {
  it('keeps app paths and refuses anything that leaves the app', () => {
    expect(safeInAppPath('/settings?tab=goals')).toBe('/settings?tab=goals')
    expect(safeInAppPath('https://evil.example')).toBeNull()
    expect(safeInAppPath('//evil.example')).toBeNull()
    expect(safeInAppPath('/settings?tab=<x>')).toBeNull()
    expect(safeInAppPath(null)).toBeNull()
  })
})

describe('parsing', () => {
  it('reads a row of the deck', () => {
    expect(parseIdeaRow(row())).toMatchObject({ id: 'a', kind: 'improvement', status: 'planned', seenStatus: 'new', unreadCount: 1 })
  })

  it('drops rows it cannot draw and unsafe destinations', () => {
    expect(parseIdeaRows([row(), row({ kind: 'rocket' }), row({ status: 'withdrawn' })])).toHaveLength(1)
    expect(parseIdeaRow(row({ status: 'done', shipped_path: 'https://evil.example' }))?.shippedPath).toBeNull()
  })

  it('reads notes', () => {
    const notes = parseNoteRows([
      { id: 'n1', author_role: 'admin', author_name: 'Yarbis', is_mine: false, internal: false, body: 'Hola', created_at: 'x' },
      { id: 'n2', author_role: 'system', body: 'x' },
    ])
    expect(notes).toEqual([{ id: 'n1', role: 'admin', authorName: 'Yarbis', isMine: false, internal: false, body: 'Hola', createdAt: 'x' }])
  })
})

describe('deck and workshop', () => {
  it('wraps around the deck', () => {
    expect(stepIndex(2, 1, 3)).toBe(0)
    expect(stepIndex(0, -1, 3)).toBe(2)
    expect(stepIndex(0, 1, 0)).toBe(0)
  })

  it('counts unread notes', () => {
    expect(unreadTotal([{ unreadCount: 1 }, { unreadCount: 2 }])).toBe(3)
  })

  it('piles open cards by kind, oldest first', () => {
    const ideas = parseIdeaRows([
      row({ id: 'b', kind: 'idea', status: 'new', created_at: '2026-12-03T00:00:00Z' }),
      row({ id: 'c', kind: 'idea', status: 'reviewing', created_at: '2026-12-01T00:00:00Z' }),
      row({ id: 'd', kind: 'idea', status: 'done', shipped_path: '/dashboard' }),
      row({ id: 'e', kind: 'problem', status: 'declined', decline_reason: 'No' }),
    ]) as Idea[]
    const piles = workshopPiles(ideas)
    expect(piles.idea.map((i) => i.id)).toEqual(['c', 'b'])
    expect(piles.problem).toEqual([])
    expect(piles.improvement).toEqual([])
  })
})

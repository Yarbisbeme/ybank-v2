// Git hooks for everyone who works on this repo, people and agents alike (AGENTS.md §3 and §8).
// Enabled by `npm install` (the prepare script sets core.hooksPath to .githooks).
//
//   pre-commit  no secrets and no real bank data in a commit (the repo is public)
//   pre-push    nothing straight to main or dev, no force push, no deleting them
//
// Plain Node, no dependencies. An emergency the owner decides on can still use --no-verify.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const PROTECTED = new Set(['main', 'dev'])
const ZERO = /^0+$/

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

function fail(lines) {
  console.error(['', '✋ YBank: ' + lines[0], ...lines.slice(1).map((l) => '   ' + l), ''].join('\n'))
  process.exit(1)
}

const isSecret = (f) => /(^|\/)(\.env(\.[^/]*)?|[^/]*\.key|credentials\.json|secrets\.json)$/i.test(f) && !/\.example$/i.test(f)
const isRealBankData = (f) =>
  /(^|\/)ybank-muestras\//i.test(f) || /(^|\/)Gastibiris\.json$/i.test(f) || (/\.eml$/i.test(f) && !/__fixtures__\//.test(f))

function preCommit() {
  const staged = git('diff', '--cached', '--name-only', '--diff-filter=ACMR').split('\n').filter(Boolean)
  const secrets = staged.filter(isSecret)
  if (secrets.length) fail([`esto parece un secreto y el repo es público:`, ...secrets, 'Sácalo del commit: git restore --staged <archivo>'])
  const real = staged.filter(isRealBankData)
  if (real.length) {
    fail([
      'datos bancarios reales: nunca entran al repo (AGENTS.md §8):',
      ...real,
      'Los fixtures del lector van en __fixtures__/, anonimizados con valores ficticios.',
    ])
  }
}

function prePush() {
  // stdin: "<local ref> <local sha> <remote ref> <remote sha>" per ref being pushed.
  const lines = readFileSync(0, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
  for (const line of lines) {
    const [, localSha, remoteRef, remoteSha] = line.split(/\s+/)
    const branch = remoteRef.replace(/^refs\/heads\//, '')
    if (PROTECTED.has(branch)) {
      fail([
        ZERO.test(localSha) ? `no se borra ${branch}.` : `nada se sube directo a ${branch}.`,
        `Trabaja en una rama desde origin/dev y abre un PR hacia dev (AGENTS.md §3).`,
      ])
    }
    if (ZERO.test(localSha) || ZERO.test(remoteSha)) continue // deleting a feature branch / a new branch
    let ancestor = true
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', remoteSha, localSha], { stdio: 'ignore' })
    } catch {
      // Not an ancestor (history rewritten), or the remote commit is not here at all: such a push
      // only goes through with --force, which would drop commits someone else pushed.
      ancestor = false
    }
    if (!ancestor) {
      fail([
        `push forzado a ${branch}: reescribe historial compartido.`,
        `Trae los cambios (git fetch && git merge origin/${branch}) en vez de rebase o --force.`,
      ])
    }
  }
}

const hook = process.argv[2]
if (hook === 'pre-commit') preCommit()
else if (hook === 'pre-push') prePush()

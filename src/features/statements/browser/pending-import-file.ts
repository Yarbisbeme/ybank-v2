export interface StagedImportFile {
  accountId: string
  file: File
}

// Held strictly in browser memory between /accounts file selection and /accounts/import mount.
let stagedImport: StagedImportFile | null = null

export function stagePendingImportFile(accountId: string, file: File): void {
  stagedImport = { accountId, file }
}

export function peekPendingImportFile(
  accountId?: string | null,
): StagedImportFile | null {
  if (!stagedImport) return null
  if (accountId && stagedImport.accountId !== accountId) {
    return null
  }
  return stagedImport
}

export function takePendingImportFile(accountId?: string | null): File | null {
  const match = peekPendingImportFile(accountId)
  if (!match) return null
  stagedImport = null
  return match.file
}

export function clearPendingImportFile(): void {
  stagedImport = null
}

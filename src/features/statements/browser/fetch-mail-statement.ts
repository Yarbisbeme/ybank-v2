import { publicEnv } from '@/shared/config/env'
import { getSupabaseBrowserClient } from '@/shared/supabase/browser'
import { attachmentFileName, mailStatementFailure, type MailStatementFailure } from '../core/mail-statement'

/** Why statement-attachment gave no PDF, as the screen says it. */
export class MailStatementError extends Error {
  constructor(readonly failure: MailStatementFailure) {
    super(failure)
    this.name = 'MailStatementError'
  }
}

/**
 * The PDF of a statement that arrived by email (backend #250): only its owner gets it, and it is
 * read here, in the browser, like one chosen by hand (its password never reaches the server).
 * fallbackName: the content-disposition name is not readable cross-origin unless exposed.
 */
export async function fetchMailStatement(emailId: string, fallbackName: string): Promise<File> {
  const { data } = await getSupabaseBrowserClient().auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new MailStatementError('signedOut')

  let response: Response
  try {
    response = await fetch(`${publicEnv.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/statement-attachment`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ emailId }),
    })
  } catch {
    throw new MailStatementError('offline')
  }

  if (!response.ok) {
    let code: string | null = null
    try {
      code = ((await response.json()) as { error?: string }).error ?? null
    } catch {
      code = null
    }
    throw new MailStatementError(mailStatementFailure(response.status, code))
  }

  const bytes = await response.blob()
  return new File([bytes], attachmentFileName(response.headers.get('content-disposition'), fallbackName), {
    type: 'application/pdf',
  })
}

/**
 * In CI the e2e suite runs as three parts at the same time (ci.yml sets E2E_PART to 1, 2 or 3),
 * each on its own runner with its own local Supabase. 01-auth-onboarding is in no part: it is the
 * "setup" project, which every part runs first, so each part signs up its own shared user.
 *
 * A part keeps its specs in file order, so specs that build on what an earlier one left (02 → 03,
 * 06 → 25) must stay in the same part: cut only where the next spec doesn't read an earlier one's
 * data. Three-digit specs go in the last part. scripts/e2e-parts.test.ts checks that every spec
 * is in exactly one part. Balanced on the run of 2026-12-17: about 6 minutes of tests each.
 */

/** Signs up the user that the other specs share. */
export const SETUP_SPEC = /[\\/]e2e[\\/]audit[\\/]01-[^\\/]*\.spec\.ts$/

export const E2E_PARTS: Record<string, RegExp> = {
  '1': /[\\/]e2e[\\/]audit[\\/](0[2-9]|1[0-9]|2[0-7])-[^\\/]*\.spec\.ts$/,
  '2': /[\\/]e2e[\\/]audit[\\/](2[89]|[3-6][0-9]|7[01])-[^\\/]*\.spec\.ts$/,
  '3': /[\\/]e2e[\\/]audit[\\/](7[2-9]|[89][0-9]|1[0-9]{2})-[^\\/]*\.spec\.ts$/,
}

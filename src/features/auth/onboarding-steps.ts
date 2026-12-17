/** One screen of the first-run setup. */
export type OnboardingStep = 'name' | 'password' | 'account';

/**
 * The screens this person still has to go through, in order. Sign-up by email already asks for
 * the name and the password, so that person sees only the account; someone who came in with
 * Google still sets a password. The counter and Atrás only count these, never the skipped ones.
 */
export function onboardingSteps(input: { needsName: boolean; needsPassword: boolean }): OnboardingStep[] {
  const steps: OnboardingStep[] = [];
  if (input.needsName) steps.push('name');
  if (input.needsPassword) steps.push('password');
  steps.push('account');
  return steps;
}

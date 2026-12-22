import { describe, expect, it } from 'vitest';
import { onboardingSteps } from './onboarding-steps';

describe('onboardingSteps', () => {
  it('leaves only the account for an email sign-up, which already gave its name and password', () => {
    expect(onboardingSteps({ needsName: false, needsPassword: false })).toEqual(['account']);
  });

  it('asks a Google sign-in with a name for its password, then the account', () => {
    expect(onboardingSteps({ needsName: false, needsPassword: true })).toEqual(['password', 'account']);
  });

  it('asks for the name first when the provider gave none', () => {
    expect(onboardingSteps({ needsName: true, needsPassword: true })).toEqual(['name', 'password', 'account']);
  });

  it('never asks for a password the person already has', () => {
    expect(onboardingSteps({ needsName: true, needsPassword: false })).toEqual(['name', 'account']);
  });
});

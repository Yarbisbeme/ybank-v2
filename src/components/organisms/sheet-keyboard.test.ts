import { describe, expect, it } from 'vitest'
import { keyboardInset } from './sheet-keyboard'

describe('keyboardInset', () => {
  it('is the part of the window the keyboard covers', () => {
    expect(keyboardInset({ innerHeight: 844, height: 508, offsetTop: 0 })).toBe(336)
  })

  it('counts a visual viewport that scrolled down (iOS)', () => {
    expect(keyboardInset({ innerHeight: 844, height: 508, offsetTop: 120 })).toBe(216)
  })

  it('a browser bar that hides is not a keyboard', () => {
    expect(keyboardInset({ innerHeight: 844, height: 780, offsetTop: 0 })).toBe(0)
    expect(keyboardInset({ innerHeight: 844, height: 844, offsetTop: 0 })).toBe(0)
  })
})

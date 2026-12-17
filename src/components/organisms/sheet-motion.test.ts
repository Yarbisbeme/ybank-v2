import { describe, expect, it } from 'vitest';
import {
  SHEET_CLOSE_SHARE,
  SHEET_FLICK_MIN_PX,
  SHEET_FLICK_SPEED,
  sheetBackdropShare,
  sheetDragCloses,
  sheetDragOffset,
} from './sheet-motion';

describe('sheetDragOffset', () => {
  it('follows the finger down one to one', () => {
    expect(sheetDragOffset(0)).toBe(0);
    expect(sheetDragOffset(120)).toBe(120);
  });

  it('gives only a little when dragged up, however far', () => {
    expect(sheetDragOffset(-10)).toBeLessThan(0);
    expect(sheetDragOffset(-10)).toBeGreaterThan(-10);
    expect(sheetDragOffset(-400)).toBeGreaterThan(-17);
  });
});

describe('sheetDragCloses', () => {
  const height = 600;

  it('closes when released past a quarter of its height', () => {
    expect(sheetDragCloses(height * SHEET_CLOSE_SHARE, 0, height)).toBe(true);
    expect(sheetDragCloses(height * SHEET_CLOSE_SHARE - 1, 0, height)).toBe(false);
  });

  it('closes on a quick flick down from a short distance', () => {
    expect(sheetDragCloses(SHEET_FLICK_MIN_PX, SHEET_FLICK_SPEED, height)).toBe(true);
  });

  it('stays for a slow, short drag', () => {
    expect(sheetDragCloses(80, 0.1, height)).toBe(false);
  });

  it('stays for a fast but tiny movement, like a shaky tap', () => {
    expect(sheetDragCloses(SHEET_FLICK_MIN_PX - 1, 2, height)).toBe(false);
  });

  it('never closes from a drag up', () => {
    expect(sheetDragCloses(-200, 3, height)).toBe(false);
  });
});

describe('sheetBackdropShare', () => {
  it('lightens the backdrop as the sheet goes down', () => {
    expect(sheetBackdropShare(0, 600)).toBe(1);
    expect(sheetBackdropShare(300, 600)).toBe(0.5);
    expect(sheetBackdropShare(900, 600)).toBe(0);
  });
});

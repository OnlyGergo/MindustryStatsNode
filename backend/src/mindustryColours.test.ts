import { describe, expect, test } from 'bun:test';
import { removeColorsFromMindustry } from '../../common/Mindustry.js';

describe('removeColorsFromMindustry', () => {
  test('strips named, hex and pop tags', () => {
    expect(removeColorsFromMindustry('[accent]Hub[] [#ff0000]Red[RED]')).toBe('Hub Red');
  });
  test('keeps bracketed words that are not colours', () => {
    expect(removeColorsFromMindustry('RawHex [Erekir]')).toBe('RawHex [Erekir]');
    expect(removeColorsFromMindustry('[scarlet]RawHex [PvE]')).toBe('RawHex [PvE]');
  });
});

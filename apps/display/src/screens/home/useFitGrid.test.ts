import { describe, expect, it } from 'vitest';
import { PACK_GAP, PACK_ROW, packSpan } from './useFitGrid';

describe('packSpan', () => {
  it('spans enough 2 px rows for the card and the gap under it', () => {
    expect(packSpan(200)).toBe((200 + PACK_GAP) / PACK_ROW);
    expect(packSpan(201) * PACK_ROW).toBeGreaterThanOrEqual(201 + PACK_GAP);
    expect(packSpan(0)).toBe(PACK_GAP / PACK_ROW);
  });
});

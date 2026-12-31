/**
 * Mindustry colour markup is only `[]` (pop), `[#rrggbb]` hex and the game's
 * named colours (Arc `Colors` plus the few Mindustry adds). Anything else in
 * brackets, like the `[Erekir]` in "RawHex [Erekir]", is part of the text.
 * Keep in step with collector/internal/mindustry/text.go.
 */
export const MINDUSTRY_COLOUR_NAMES = ['clear', 'black', 'white', 'lightgray', 'gray', 'darkgray', 'lightgrey', 'grey', 'darkgrey', 'blue', 'navy', 'royal', 'slate', 'sky', 'cyan', 'teal', 'green', 'acid', 'lime', 'forest', 'olive', 'yellow', 'gold', 'goldenrod', 'orange', 'brown', 'tan', 'brick', 'scarlet', 'crimson', 'red', 'salmon', 'pink', 'coral', 'magenta', 'purple', 'violet', 'maroon', 'accent', 'unlaunched', 'highlight', 'stat', 'negstat'] as const;

const NAME_ALT = MINDUSTRY_COLOUR_NAMES.join('|');

const COLOUR_TAG = new RegExp(`\\[(?:#[0-9a-f]{3,8}|${NAME_ALT})?\\]`, 'gi');

/**
 * The same rule as a POSIX regex for Postgres (`regexp_replace(..., 'gi')`, case-insensitive).
 */
export const MINDUSTRY_COLOUR_TAG_POSIX = `\\[(#[0-9a-f]{3,8}|${NAME_ALT})?\\]`;

export function removeColorsFromMindustry(text: string | null): string | null {
    if (text === null) return null;
    return text.replace(COLOUR_TAG, '');
}

/** Allocation metadata preceding the stable payload. Never scanned as Values. */
export const HeapLayout = {
    next: 0,
    bytes: 8,
    kind: 16,
    marked: 24,
    greyNext: 32,
    size: 40,
} as const;
export const HeapKind = {
    raw: 0,
    object: 1,
    property: 2,
    cell: 3,
    environment: 4,
    boundData: 5,
    valueList: 6,
    symbol: 7,
    mapEntry: 8,
    weakEntry: 9,
    /** A string concatenation not yet copied (strings.ts): length, left, right. */ rope: 10,
} as const;
/** Internal contiguous, initialized Value storage; exposed only as CellTag roots. */
export const ValueListLayout = { count: 0, values: 8, size: 8 } as const;
/** Stack-owned precise root record, linked only while its JS function is active. */
export const RootLayout = { next: 0, values: 8, count: 16, size: 24 } as const;

/** Heap-block kind for an unallocated cell. */
export const FreeKind = 255;
/** Chunk header: next chunk, cell size, first cell, end of the carved cells,
 * and ceil(2^40 / cell size), which turns the division of rt.blockOf into a
 * multiplication (exact for every offset inside a chunk). */
/** sweepNext links the chunks of a class that are still to be swept (rt.unswept). */
export const ChunkLayout = {
    next: 0,
    cellSize: 8,
    cells: 16,
    carved: 24,
    magic: 32,
    sweepNext: 40,
    size: 64,
} as const;
/** Large mapping header, followed by the block header. */
export const LargeLayout = { next: 0, bytes: 8, size: 64 } as const;
export const chunkBytes = 1 << 16;

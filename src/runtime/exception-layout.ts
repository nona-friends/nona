// Join appends its contiguous builder to the [next, object, mask] record.
export const joinBuilderOffset = 24;

export const HandlerLayout = {
    next: 0,
    stack: 8,
    target: 16,
    roots: 24,
    value: 32,
    cleanup: 40,
    gp: 48,
    xmm: 112,
    kind: 272,
    size: 280,
} as const;
export const preservedGp = [
    "rbx",
    "rbp",
    "rsi",
    "rdi",
    "r12",
    "r13",
    "r14",
    "r15",
] as const;
export const preservedXmm = [
    "xmm6",
    "xmm7",
    "xmm8",
    "xmm9",
    "xmm10",
    "xmm11",
    "xmm12",
    "xmm13",
    "xmm14",
    "xmm15",
] as const;

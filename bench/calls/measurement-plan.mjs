// One plan per input guarantees the same warm-ups, cache state and runtime
// order for each tree. Reverse the two revisions after every adjacent pair.
export function* measurementPlan({ runs, builds, nodeOnly, paired }) {
    let pair = 0;
    function* emit(event) {
        const order = paired ? (pair % 2 ? [1, 0] : [0, 1]) : [0];
        for (const [position, revision] of order.entries())
            yield {
                revision,
                sample: {
                    ...event,
                    warmup: event.sample === 0,
                    ...(paired ? { pair, position } : {}),
                },
            };
        pair++;
    }
    if (!nodeOnly)
        for (const cache of ["disabled", "warm"])
            for (let sample = 0; sample <= builds; sample++)
                yield* emit({ kind: "compile", cache, sample });
    for (let sample = 0; sample <= runs; sample++)
        for (const runtime of nodeOnly
            ? ["node"]
            : sample % 2
              ? ["nona", "node"]
              : ["node", "nona"])
            yield* emit({ kind: "run", runtime, sample });
}

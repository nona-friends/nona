# Native background worker pool

The Linux x64 and Windows x64 entry points can link one native worker pool
through the internal module `nona:internal/worker-pool`. The module registers
an event-loop poller on its first submission. The native pool starts when
the first valid job reaches admission. Programs that do not import the
module do not link its code or storage. The native workers do not require
an additional library. Windows uses thread handles and address waits, and
Linux uses direct syscalls for thread stacks, thread creation and futexes.

## Admission and ownership

`configure(workers, capacity)` sets the number of workers from 1 through 16
and the descriptor capacity from 1 through 64 before starting the pool.
The default is four workers and 64 descriptors. The capacity includes queued,
running and undelivered terminal work. `submit(kind, bytes, callback, gated)`
returns an opaque handle when admitted and synchronously throws
`ERR_NATIVE_POOL_SATURATED` when all descriptors are occupied. An admission
failure has no callback. A descriptor owns up to 1 MiB of native payload
copied from a fixed, attached, non-shared `Uint8Array` view. Workers access
only native descriptors and buffers. The event-loop module retains each
JavaScript callback and any managed values captured by it until delivery.
The event loop copies the remaining callbacks to a fresh map every 64
completions so that deleted insertion records stay bounded even when a
long-running request outlives many generations of other requests.

A short native lock serializes admission, queue claims, cancellation,
publication and descriptor reclamation. Every admission receives a fresh
numeric generation and queued work is claimed in admission order. A worker
owns the payload while its slot is running. A ready slot stores a single
terminal result, which the event-loop thread takes and releases exactly once.
Reclaiming a descriptor clears its generation before reuse. An old handle
cannot observe, cancel or release a later job in that slot. The job's
callback can keep a caller's resource alive. An adapter that reuses a
resource independently of the job must also validate the resource's own
generation before acting on the completion.

## Completion, cancellation and shutdown

`cancel(handle)` returns true only when it wins the cancellation decision.
It publishes queued cancellation immediately. A running worker retains its
storage until it returns and publishes cancellation if that request won.
Cancellation does not interrupt a blocking native system call or undo its
side effects. A result published first wins even while it awaits JavaScript
dispatch. Completion wakes a sleeping event loop. The I/O phase copies the
result to managed storage, releases native ownership and calls
`callback(error, bytes)` on the JavaScript thread. Cancellation reports
`ERR_NATIVE_POOL_CANCELLED`. An operation failure reports its native status
through `error.nativeStatus`. Outstanding jobs keep the event loop alive
through dispatch. `stats()` reports started, unjoined worker and descriptor counts and
the event-loop totals for accepted, completed, failed, cancelled and rejected
submissions. The same locked snapshot includes `payloadBytes`, the sum of
the actual input view lengths for queued, running and undelivered jobs.
Divide by `pending` when nonzero for mean native payload per admitted job.
This excludes descriptor storage, thread stacks and managed callback data.
The native race test retains one 1 KiB job across 128 short operations,
reports the observed delay of a 2 ms timer, and checks that all descriptor,
payload and thread counts reach zero after shutdown.

`shutdown()` closes admission and returns a promise that settles after
accepted work and its callbacks drain and native thread resources are joined
and released. `shutdown(true)` requests cancellation of all queued and
running work. Repeated calls share the first shutdown decision and promise.
Normal event-loop exit also joins idle workers, after `beforeExit` listeners
have had a chance to schedule more work. Forced process termination follows
the existing process exit behavior.

The two initial worker operations are internal probes. Kind 1 inverts its
native payload bytes, and kind 2 returns an operation error. A gated probe
pauses until its handle is released or cancelled. This lets the
worker pool tests control queueing and
publication without filesystem or network effects. Future adapters must
supply native operation handlers and map their results on the event-loop
thread. Worker code must not call JavaScript, the managed allocator, the
collector or other runtimes that require a JavaScript thread or Linux libc
thread-local state. Public filesystem, resolver and compression operations
have their own adapter work.

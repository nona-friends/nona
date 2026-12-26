import { RuntimeBuilder, slot } from "./abi.js";

const STACK_BYTES = 1024 * 1024;
const GUARD_BYTES = 4096;
const MAPPING_BYTES = STACK_BYTES + GUARD_BYTES;

// Native thread record: { mapping, tid }. CLONE_PARENT_SETTID publishes the
// tid before clone returns; CLONE_CHILD_CLEARTID clears it and issues a
// non-private futex wake on exit. Join must use that same futex namespace.
export function emitLinuxPoolThreads(b: RuntimeBuilder): void {
    b.fn("workerPool.startThread", 88, (a) => {
        a.store(slot(40), "rdi");
        a.store(slot(48), "rsi");
        a.store(slot(56), "rcx");
        a.store(slot(64), "rdx");
        const failed = a.unique("failed"),
            unmap = a.unique("unmap"),
            child = a.unique("child"),
            done = a.unique("done");
        a.mov("rdi", 0);
        a.mov("rsi", MAPPING_BYTES);
        a.mov("rdx", 3); // PROT_READ | PROT_WRITE
        a.mov("r10", 0x22); // MAP_PRIVATE | MAP_ANONYMOUS
        a.mov("r8", -1);
        a.mov("r9", 0);
        a.syscall(9); // mmap
        a.cmp("rax", -4095);
        a.jcc("ae", failed);
        a.store(slot(72), "rax");
        a.mov("rdi", "rax");
        a.mov("rsi", GUARD_BYTES);
        a.mov("rdx", 0); // PROT_NONE
        a.syscall(10); // mprotect
        a.test("rax", "rax");
        a.jcc("ne", unmap);
        a.load("rsi", slot(72));
        a.load("rdx", slot(56));
        a.store({ base: "rdx" }, "rsi");
        a.add("rdx", 8);
        a.mov("r10", "rdx");
        a.add("rsi", MAPPING_BYTES - 16);
        a.load("r11", slot(64));
        a.store({ base: "rsi" }, "r11");
        // VM | FS | FILES | SIGHAND | THREAD | SYSVSEM | PARENT_SETTID | CHILD_CLEARTID
        a.mov("rdi", 0x350f00);
        a.mov("r8", 0);
        a.syscall(56); // clone
        a.test("rax", "rax");
        a.jcc("e", child);
        a.cmp("rax", -4095);
        a.jcc("ae", unmap);
        a.mov("rax", 1);
        a.jmp(done);
        a.label(child);
        a.load("r11", { base: "rsp" });
        a.add("rsp", 16);
        a.sub("rsp", 32); // Win64 shadow space, aligned before call
        a.callRegister("r11");
        a.mov("rdi", 0);
        a.syscall(60); // exit this thread
        a.label(unmap);
        a.load("rdi", slot(72));
        a.mov("rsi", MAPPING_BYTES);
        a.syscall(11); // munmap
        a.label(failed);
        a.mov("rax", 0);
        a.label(done);
        a.load("rdi", slot(40));
        a.load("rsi", slot(48));
    });
    b.fn("workerPool.joinThread", 72, (a) => {
        a.store(slot(40), "rdi");
        a.store(slot(48), "rsi");
        a.store(slot(56), "rcx");
        const again = a.unique("again"),
            exited = a.unique("exited");
        a.label(again);
        a.load("rdi", slot(56));
        a.add("rdi", 8);
        a.load("rdx", { base: "rdi" }, 32);
        a.test("rdx", "rdx");
        a.jcc("e", exited);
        a.mov("rsi", 0); // FUTEX_WAIT, matching the kernel's exit wake
        a.mov("r10", 0);
        a.syscall(202);
        a.jmp(again); // retry on signals, value changes and spurious wakes
        a.label(exited);
        a.load("rdi", slot(56));
        a.load("rdi", { base: "rdi" });
        a.mov("rsi", MAPPING_BYTES);
        a.syscall(11); // munmap the returned thread's stack
        a.load("rdi", slot(40));
        a.load("rsi", slot(48));
    });
    // RCX: address; EDX: expected sequence; R8: timeout ms, or -1.
    b.fn("workerPool.wait", 88, (a) => {
        a.store(slot(40), "rdi");
        a.store(slot(48), "rsi");
        a.store(slot(56), "rdx");
        a.mov("rdi", "rcx");
        a.mov("rsi", 128); // FUTEX_WAIT_PRIVATE
        a.mov("r10", 0);
        const invoke = a.unique("invoke");
        a.cmp("r8", -1);
        a.jcc("e", invoke);
        a.mov("rax", "r8");
        a.mov("rdx", 0);
        a.mov("r11", 1000);
        a.div("r11");
        a.store(slot(64), "rax");
        a.mov("r11", 1000000);
        a.imul("rdx", "r11");
        a.store(slot(72), "rdx");
        a.lea("r10", slot(64));
        a.label(invoke);
        a.load("rdx", slot(56), 32);
        a.syscall(202);
        a.load("rdi", slot(40));
        a.load("rsi", slot(48));
    });
    b.fn("workerPool.wake", 56, (a) => {
        a.store(slot(40), "rdi");
        a.store(slot(48), "rsi");
        a.mov("rdi", "rcx");
        a.mov("rsi", 129); // FUTEX_WAKE_PRIVATE
        a.mov("rdx", 0x7fffffff);
        a.syscall(202);
        a.load("rdi", slot(40));
        a.load("rsi", slot(48));
    });
}

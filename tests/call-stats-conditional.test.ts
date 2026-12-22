import { test } from "node:test";
import assert from "node:assert/strict";
import { Assembler, setCallCounter } from "../src/backend/x64/assembler.js";
import { RuntimeBuilder } from "../src/runtime/abi.js";
import { linkHost } from "./helpers/program.js";
import { runNative } from "./helpers/native.js";

test(
    "721: conditional call statistics preserve flags and count only executed calls",
    {
        skip: process.arch !== "x64",
    },
    () => {
        for (const counted of [false, true]) {
            const b = new RuntimeBuilder();
            b.data("test.count", new Uint8Array(8), ".data");
            b.data("test.calls", new Uint8Array(8), ".data");
            b.fn("test.callee", 40, (a) =>
                a.incrementMemory({ rip: "test.calls" }),
            );
            const a = new Assembler("entry");
            a.initializeStack();
            a.sub("rsp", 40);
            try {
                if (counted)
                    setCallCounter((target) =>
                        target === "test.callee" ? "test.count" : undefined,
                    );
                for (const value of [0, 1, 0, 1]) {
                    a.mov("rax", value);
                    a.cmp("rax", 0);
                    a.callUnless("e", "test.callee");
                }
            } finally {
                setCallCounter(undefined);
            }
            for (const [symbol, expected] of [
                ["test.count", counted ? 2 : 0],
                ["test.calls", 2],
            ] as const) {
                a.load("rax", { rip: symbol });
                a.cmp("rax", expected);
                a.jcc("ne", "test.fail");
            }
            a.mov("rcx", 0);
            a.callImport("ExitProcess");
            a.label("test.fail");
            a.mov("rcx", 42);
            a.callImport("ExitProcess");
            a.label("entry.end");
            const run = runNative(
                linkHost({
                    ...b.bundle,
                    fragments: [
                        ...b.bundle.fragments,
                        { ...a.finish(), name: "entry", section: ".text" },
                    ],
                    imports: [
                        {
                            dll: "KERNEL32.dll",
                            name: "ExitProcess",
                            symbol: "ExitProcess",
                        },
                    ],
                    functions: [
                        ...b.bundle.functions,
                        {
                            begin: "entry",
                            end: "entry.end",
                            prologSize: 4,
                            stackAllocation: 40,
                            savedRegisters: [],
                        },
                    ],
                    entry: "entry",
                }),
            );
            assert.equal(run.error, undefined);
            assert.equal(run.status, 0, run.stderr.toString());
        }
    },
);

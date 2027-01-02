// The diagnostic builder installs this native builtin. Its four calls exercise
// rt.alloc, allocRawSlow and the small raw allocator's empty/free-list paths.
console.log(globalThis.allocationFixture());

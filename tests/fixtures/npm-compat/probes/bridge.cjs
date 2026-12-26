// Vue's optional peer is installed in the compiler checkout only. Node
// resolves it here, while Nona records the literal lookup during the build.
try {
    require.resolve("typescript");
    throw new Error("Undeclared TypeScript peer resolved");
} catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
}
module.exports = require("nona-dual");

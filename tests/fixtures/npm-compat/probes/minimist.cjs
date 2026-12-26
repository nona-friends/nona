const parse = require("minimist");
const args = parse(["--count", "4", "-v", "--", "file"]);
console.log(args.count + 1, args.v, args._[0]);

// is-odd loads is-number 6 from its own node_modules alongside the root 7.
const isOdd = require("is-odd");
const isNumber = require("is-number");
const nested = require("is-odd/node_modules/is-number");
console.log(require("is-number/package.json").version, isNumber("2.5"));
console.log(
    require("is-odd/node_modules/is-number/package.json").version,
    nested !== isNumber,
    nested("2.5"),
    isOdd("7"),
    isOdd(8),
);

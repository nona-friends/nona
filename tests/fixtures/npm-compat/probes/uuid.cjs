const { parse, stringify, version } = require("uuid");
const id = "109156be-c4fb-41ea-b1b4-efe1671c5836";
console.log(stringify(parse(id)), version(id));

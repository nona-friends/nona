const semver = require("semver");
console.log(semver.maxSatisfying(["1.0.0", "1.8.1", "2.0.0"], "^1.1.0"));

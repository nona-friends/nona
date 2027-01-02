import { chunk, sum } from "lodash-es";
console.log(chunk([1, 2, 3, 4, 5], 2).map(sum).join(","));

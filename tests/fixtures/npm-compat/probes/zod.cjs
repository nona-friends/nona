const { z } = require("zod");
const schema = z.object({ n: z.number().int() });
console.log(schema.parse({ n: 42 }).n, schema.safeParse({ n: 1.5 }).success);

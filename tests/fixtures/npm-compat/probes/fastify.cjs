const app = require("fastify")();
app.get("/items", () => []);
console.log(app.hasRoute({ method: "GET", url: "/items" }));

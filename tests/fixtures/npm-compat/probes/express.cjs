const express = require("express");
const app = express();
app.set("title", "fixture");
app.get("/items/:id", (req, res) => res.send(req.params.id));
console.log(app.get("title"), typeof app.handle);

const EventEmitter = require("eventemitter3");
const events = new EventEmitter();
events.once("value", (value) => console.log(value));
events.emit("value", 42);
console.log(events.emit("value", 99));

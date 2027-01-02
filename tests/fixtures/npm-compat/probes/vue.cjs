const { h, isVNode } = require("vue");
const node = h("span", { id: "message" }, "hello");
console.log(isVNode(node), node.type, node.props.id, node.children);

const { ref, computed } = require("@vue/reactivity");
const count = ref(2);
const doubled = computed(() => count.value * 2);
console.log(doubled.value);
count.value++;
console.log(doubled.value);

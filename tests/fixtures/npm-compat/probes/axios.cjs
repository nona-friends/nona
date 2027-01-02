const axios = require("axios");
console.log(
    axios.getUri({
        baseURL: "https://example.invalid/api",
        url: "/items",
        params: { page: 2 },
    }),
);

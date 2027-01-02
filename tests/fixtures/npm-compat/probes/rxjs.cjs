const { of, map, toArray } = require("rxjs");
of(1, 2, 3)
    .pipe(
        map((x) => x * 2),
        toArray(),
    )
    .subscribe((values) => console.log(values.join(",")));

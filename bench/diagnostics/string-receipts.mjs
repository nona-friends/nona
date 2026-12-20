// Complete values and observable event order, emitted only in VERIFY mode.
export function replacementReceipts() {
    const events = [];
    const subject = {
        toString() {
            events.push("subject");
            return "a1 a2";
        },
    };
    const replacement = {
        toString() {
            events.push("replacement");
            return "$&-$1-$$-$`-$'";
        },
    };
    const pattern = String.prototype.replace.call(
        subject,
        /a(\d)/g,
        replacement,
    );
    const callbacks = "a1 a2".replace(
        /a(\d)/g,
        (match, digit, offset, text) => {
            events.push([match, digit, offset, text]);
            return digit + "X".replace(/X/, () => "!");
        },
    );
    const custom = /x/g;
    let attempt = 0;
    custom.exec = function () {
        events.push("exec" + attempt);
        if (attempt++ === 2) return null;
        const index = attempt - 1;
        return {
            get 0() {
                events.push("match" + index);
                return "x";
            },
            get index() {
                events.push("index" + index);
                return index;
            },
            length: 1,
        };
    };
    const generic = "xx".replace(custom, (match, offset) => {
        events.push("callback" + offset);
        return match.toUpperCase();
    });
    return {
        pattern,
        callbacks,
        generic,
        events,
        zero: "😀a".replace(/(?:)/gu, "|"),
        zeroCallback: "ab".replace(/(?:)/g, (match, offset) => String(offset)),
        plain: "a.a".replaceAll("a", "$$$&"),
    };
}

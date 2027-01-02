import { CompileError } from "../diagnostics.js";
import type { Token, TokenStream } from "./token.js";
// Runtime part selection moved to the parsed AST (#438); the names stay
// importable from the lexer.
export {
    collectSourceUsage,
    mergeSourceUsage,
    recordKeptUsage,
    requireRuntimePrelude,
    type LinkReasons,
    type SourceUsage,
} from "./link-usage.js";

/** Throws when a RegExp literal's pattern is invalid for the given (already checked) flags. */
export type RegExpValidator = (pattern: string, flags: string) => void;
let regExpValidator: RegExpValidator | undefined;
/**
 * Installs the RegExp literal validator. The lexer does not depend on the
 * runtime: compiler.ts installs the runtime's pattern compiler
 * (src/regexp-validator.ts). Without a validator only the flags are checked.
 */
export function setRegExpValidator(
    validator: RegExpValidator | undefined,
): void {
    regExpValidator = validator;
}
function validateRegExpPattern(pattern: string, flags: string): void {
    regExpValidator?.(pattern, flags);
}

export function lex(
    source: string,
    options: { module?: boolean } = {},
): TokenStream {
    const tokens: TokenStream = [];
    Object.defineProperty(tokens, "source", { value: source });
    let i = 0,
        lineBreak = false,
        regexpAllowed = true;
    const parentheses: boolean[] = [];
    const braces: boolean[] = [];
    const expressionBodyDepth: number[] = [];
    const legacyDecimal = /(?:[0-9]+\.?[0-9]*)(?:[eE][+-]?[0-9]+)?/y;
    const legacyOctal = /0[0-7]+(?![0-9])/y;
    // ES2021 separators are allowed between digits, except in legacy forms.
    const numericLiteral =
        /(?:0[xX][0-9a-fA-F](?:_?[0-9a-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*|(?:(?:0|[1-9](?:_?[0-9])*)(?:\.(?:[0-9](?:_?[0-9])*)?)?|\.[0-9](?:_?[0-9])*)(?:[eE][+-]?[0-9](?:_?[0-9])*)?)/y;
    const matchAtCursor = (pattern: RegExp) => {
        pattern.lastIndex = i;
        return pattern.exec(source);
    };
    const fail = (message: string, start = i): never => {
        throw new CompileError([
            {
                code: "E_LEX",
                message,
                file: "",
                span: { start, end: Math.max(start + 1, i) },
            },
        ]);
    };
    const newline = (c: string) => /[\n\r\u2028\u2029]/.test(c);
    const identifierStart = (c: string) => /^[$_\p{ID_Start}]$/u.test(c);
    const identifierPart = (c: string) =>
        /^[$\u200c\u200d\p{ID_Continue}]$/u.test(c);
    const codePoint = () =>
        i < source.length ? String.fromCodePoint(source.codePointAt(i)!) : "";
    // Called immediately after the 'u'; positions remain UTF-16 source offsets.
    const unicodeEscape = (start: number): string => {
        if (source[i] === "{") {
            i++;
            const begin = i;
            while (i < source.length && /[0-9a-f]/i.test(source[i]!)) i++;
            const digits = source.slice(begin, i),
                value = parseInt(digits, 16);
            if (!digits || source[i] !== "}" || value > 0x10ffff)
                fail("Invalid Unicode code point escape", start);
            i++;
            return String.fromCodePoint(value);
        }
        const digits = source.slice(i, i + 4);
        if (digits.length !== 4 || !/^[0-9a-f]+$/i.test(digits))
            fail("Invalid Unicode escape", start);
        i += 4;
        return String.fromCharCode(parseInt(digits, 16));
    };
    const push = (
        kind: Token["kind"],
        start: number,
        value?: string | number | bigint,
    ) => {
        const text = source.slice(start, i),
            previous = tokens.at(-1);
        tokens.push({
            kind,
            text,
            value,
            span: { start, end: i },
            lineBreakBefore: lineBreak,
        });
        lineBreak = false;
        if (kind === "punct" && text === "(")
            parentheses.push(
                previous?.kind === "word" &&
                    ["if", "while", "for", "with", "switch", "catch"].includes(
                        String(previous.value),
                    ),
            );
        if (kind === "punct" && text === ")") {
            regexpAllowed = parentheses.pop() ?? false;
            return;
        }
        // A function expression's body ends an expression: `function(){} / x` divides.
        if (kind === "word" && (value === "function" || value === "class")) {
            const before =
                previous?.kind === "word" && previous.value === "async"
                    ? tokens.at(-3)
                    : previous;
            const expressionPosition =
                !!before &&
                ((before.kind === "punct" &&
                    ![";", "{", "}", ")", "]"].includes(before.text)) ||
                    (before.kind === "word" &&
                        [
                            "return",
                            "throw",
                            "typeof",
                            "void",
                            "delete",
                            "new",
                            "in",
                            "instanceof",
                            "yield",
                            "await",
                            "case",
                        ].includes(String(before.value))));
            if (expressionPosition)
                expressionBodyDepth.push(parentheses.length);
        }
        if (
            kind === "punct" &&
            text === "{" &&
            expressionBodyDepth.at(-1) === parentheses.length &&
            (previous?.text === ")" || previous?.kind === "word")
        ) {
            expressionBodyDepth.pop();
            braces.push(false);
        } else if (kind === "punct" && text === "{")
            braces.push(
                !previous ||
                    (!(
                        previous.kind === "punct" &&
                        ["=", "(", "[", ",", ":", "?"].includes(previous.text)
                    ) &&
                        !(
                            previous.kind === "word" &&
                            ["return", "yield"].includes(String(previous.value))
                        )),
            );
        if (kind === "punct" && text === "}") {
            regexpAllowed = braces.pop() ?? true;
            return;
        }
        // A keyword before `/` starts a RegExp (`export default /x/`), unless it is a property name (`a.default / 2`).
        if (kind === "word") {
            const property =
                previous?.kind === "punct" &&
                (previous.text === "." || previous.text === "?.");
            regexpAllowed =
                !property &&
                [
                    "return",
                    "throw",
                    "case",
                    "delete",
                    "void",
                    "typeof",
                    "instanceof",
                    "in",
                    "new",
                    "yield",
                    "await",
                    "else",
                    "do",
                    "default",
                    "extends",
                ].includes(String(value));
            return;
        }
        if (
            kind === "number" ||
            kind === "string" ||
            kind === "regexp" ||
            kind === "templateTail" ||
            kind === "templateNoSub"
        ) {
            regexpAllowed = false;
            return;
        }
        if (kind === "templateHead" || kind === "templateMiddle") {
            regexpAllowed = true;
            return;
        }
        regexpAllowed =
            kind === "punct" && !["}", "]", "++", "--"].includes(text);
    };
    const templates: { depth: number }[] = [];
    const templateSegment = (start: number, continued: boolean): void => {
        let cooked: string | undefined = "";
        while (i < source.length) {
            const char = source[i++]!;
            if (char === "`") {
                push(
                    continued ? "templateTail" : "templateNoSub",
                    start,
                    cooked,
                );
                if (continued) templates.pop();
                return;
            }
            if (char === "$" && source[i] === "{") {
                i++;
                push(
                    continued ? "templateMiddle" : "templateHead",
                    start,
                    cooked,
                );
                if (!continued) templates.push({ depth: 0 });
                return;
            }
            if (char === "\\") {
                if (i >= source.length) fail("Unterminated template", start);
                const escape = source[i++]!;
                if (newline(escape)) {
                    if (escape === "\r" && source[i] === "\n") i++;
                    continue;
                }
                if (escape === "u") {
                    const braced = source[i] === "{";
                    const match = braced
                        ? /^\{([0-9a-f]+)\}/i.exec(source.slice(i))
                        : null;
                    const valid = braced
                        ? !!match && parseInt(match[1]!, 16) <= 0x10ffff
                        : /^[0-9a-f]{4}$/i.test(source.slice(i, i + 4));
                    if (valid) {
                        const decoded = unicodeEscape(i - 2);
                        if (cooked !== undefined) cooked += decoded;
                    } else cooked = undefined;
                    continue;
                }
                if (escape === "x") {
                    const digits = source.slice(i, i + 2);
                    if (!/^[0-9a-f]{2}$/i.test(digits)) {
                        cooked = undefined;
                        continue;
                    }
                    if (cooked !== undefined)
                        cooked += String.fromCharCode(parseInt(digits, 16));
                    i += 2;
                    continue;
                }
                if (
                    /[1-9]/.test(escape) ||
                    (escape === "0" && /[0-9]/.test(source[i] ?? ""))
                ) {
                    cooked = undefined;
                    continue;
                }
                const escapes: Record<string, string> = {
                    n: "\n",
                    r: "\r",
                    t: "\t",
                    b: "\b",
                    f: "\f",
                    v: "\v",
                    "0": "\0",
                };
                if (cooked !== undefined) cooked += escapes[escape] ?? escape;
                continue;
            }
            if (char === "\r") {
                if (source[i] === "\n") i++;
                if (cooked !== undefined) cooked += "\n";
                continue;
            }
            if (cooked !== undefined) cooked += char;
        }
        fail("Unterminated template", start);
    };
    while (i < source.length) {
        const c = source[i]!;
        // ES2023 hashbang comment: only at the very start of the source text.
        if (i === 0 && source.startsWith("#!")) {
            while (i < source.length && !newline(source[i]!)) i++;
            continue;
        }
        if (/\s/.test(c)) {
            if (newline(c)) lineBreak = true;
            i++;
            continue;
        }
        // Annex B.1.3 HTML-like comments (script goal only).
        if (
            !options.module &&
            (source.startsWith("<!--", i) ||
                (lineBreak && source.startsWith("-->", i)))
        ) {
            while (i < source.length && !newline(source[i]!)) i++;
            continue;
        }
        if (source.startsWith("//", i)) {
            i += 2;
            while (i < source.length && !newline(source[i]!)) i++;
            continue;
        }
        if (source.startsWith("/*", i)) {
            const start = i;
            i += 2;
            while (i < source.length && !source.startsWith("*/", i)) {
                if (newline(source[i]!)) lineBreak = true;
                i++;
            }
            if (i === source.length) fail("Unterminated comment", start);
            i += 2;
            continue;
        }
        const start = i;
        if (c === "`") {
            i++;
            templateSegment(start, false);
            continue;
        }
        if (templates.length && c === "{") {
            templates[templates.length - 1]!.depth++;
            i++;
            push("punct", start);
            continue;
        }
        if (templates.length && c === "}") {
            const current = templates[templates.length - 1]!;
            i++;
            push("punct", start);
            if (current.depth > 0) current.depth--;
            else templateSegment(i, true);
            continue;
        }
        // ES2022 private names (#x): an identifier after '#', as one token.
        const privateName =
            c === "#" &&
            i + 1 < source.length &&
            (identifierStart(
                String.fromCodePoint(source.codePointAt(i + 1)!),
            ) ||
                source[i + 1] === "\\");
        if (privateName || identifierStart(codePoint()) || c === "\\") {
            if (privateName) i++;
            let value = "";
            while (i < source.length) {
                let char = codePoint();
                const valid = value ? identifierPart : identifierStart;
                if (char === "\\") {
                    const escapeStart = i;
                    i++;
                    if (source[i++] !== "u")
                        fail("Identifier escape must be Unicode", escapeStart);
                    char = unicodeEscape(escapeStart);
                    if (!valid(char))
                        fail(
                            "Invalid escaped identifier character",
                            escapeStart,
                        );
                } else {
                    if (!valid(char)) break;
                    i += char.length;
                }
                value += char;
            }
            if (privateName) {
                push("private", start, "#" + value);
                continue;
            }
            push("word", start, value);
            continue;
        }
        if (
            /[0-9]/.test(c) ||
            (c === "." && /[0-9]/.test(source[i + 1] ?? ""))
        ) {
            const legacy = c === "0" && /[0-9]/.test(source[i + 1] ?? "");
            const match = matchAtCursor(
                legacy ? legacyDecimal : numericLiteral,
            );
            if (!match) fail("Invalid numeric literal");
            let spelling = match![0];
            // Annex B.1.1: LegacyOctalIntegerLiteral and NonOctalDecimalIntegerLiteral (sloppy mode only).
            const octal = legacy && matchAtCursor(legacyOctal);
            if (octal) {
                spelling = octal[0];
                i += spelling.length;
                if (
                    i < source.length &&
                    (identifierPart(codePoint()) || source[i] === "\\")
                )
                    fail("Invalid numeric literal", start);
                push("number", start, parseInt(spelling.slice(1), 8));
                tokens.at(-1)!.legacyOctal = true;
                continue;
            }
            i += spelling.length;
            if (legacy) {
                if (
                    i < source.length &&
                    (identifierPart(codePoint()) || source[i] === "\\")
                )
                    fail("Invalid numeric literal", start);
                push(
                    "number",
                    start,
                    Number(spelling.replace(/^0+(?=[0-9])/, "")),
                );
                tokens.at(-1)!.legacyOctal = true;
                continue;
            }
            const digits = spelling.replace(/_/g, "");
            if (
                source[i] === "n" &&
                (/^[0-9]+$/.test(digits) || /^0[xXbBoO]/.test(digits))
            ) {
                i++;
                if (
                    i < source.length &&
                    (identifierPart(codePoint()) || source[i] === "\\")
                )
                    fail("Invalid BigInt literal", start);
                push("number", start, BigInt(digits));
                continue;
            }
            if (
                i < source.length &&
                (identifierPart(codePoint()) || source[i] === "\\")
            )
                fail("Invalid numeric literal", start);
            push("number", start, Number(digits));
            continue;
        }
        if (c === '"' || c === "'") {
            const quote = c;
            let value = "",
                legacyOctal = false;
            i++;
            while (i < source.length && source[i] !== quote) {
                const char = source[i++]!;
                if (char === "\r" || char === "\n")
                    fail("Unescaped line terminator in string", start);
                if (char !== "\\") {
                    value += char;
                    continue;
                }
                if (i >= source.length) fail("Unterminated string", start);
                const escape = source[i++]!;
                if (newline(escape)) {
                    if (escape === "\r" && source[i] === "\n") i++;
                    continue;
                }
                if (escape === "u") {
                    value += unicodeEscape(i - 2);
                    continue;
                }
                if (escape === "x") {
                    const count = 2,
                        digits = source.slice(i, i + count);
                    if (digits.length !== count || !/^[0-9a-f]+$/i.test(digits))
                        fail("Invalid hexadecimal escape", i - 2);
                    value += String.fromCharCode(parseInt(digits, 16));
                    i += count;
                    continue;
                }
                if (
                    /[0-9]/.test(escape) &&
                    (escape !== "0" || /[0-9]/.test(source[i] ?? ""))
                ) {
                    // Annex B.1.2: LegacyOctalEscapeSequence and NonOctalDecimalEscapeSequence (sloppy mode only).
                    legacyOctal = true;
                    if (escape === "8" || escape === "9") {
                        value += escape;
                        continue;
                    }
                    let digits = escape;
                    const limit = escape <= "3" ? 3 : 2;
                    while (
                        digits.length < limit &&
                        /[0-7]/.test(source[i] ?? "")
                    )
                        digits += source[i++];
                    value += String.fromCharCode(parseInt(digits, 8));
                    continue;
                }
                const escapes: Record<string, string> = {
                    n: "\n",
                    r: "\r",
                    t: "\t",
                    b: "\b",
                    f: "\f",
                    v: "\v",
                    "0": "\0",
                    "\\": "\\",
                    '"': '"',
                    "'": "'",
                };
                value += escapes[escape] ?? escape;
            }
            if (i >= source.length) fail("Unterminated string", start);
            i++;
            push("string", start, value);
            if (legacyOctal) tokens.at(-1)!.legacyOctal = true;
            continue;
        }
        if (c === "/" && regexpAllowed) {
            i++;
            let inClass = false,
                closed = false;
            while (i < source.length) {
                const char = source[i++]!;
                if (newline(char))
                    fail("Unterminated regular expression literal", start);
                if (char === "\\") {
                    if (i >= source.length || newline(source[i]!))
                        fail("Unterminated regular expression literal", start);
                    i++;
                    continue;
                }
                if (char === "[") inClass = true;
                else if (char === "]") inClass = false;
                else if (char === "/" && !inClass) {
                    closed = true;
                    break;
                }
            }
            if (!closed) fail("Unterminated regular expression literal", start);
            const pattern = source.slice(start + 1, i - 1),
                flagStart = i;
            while (i < source.length && identifierPart(codePoint()))
                i += codePoint().length;
            const flags = source.slice(flagStart, i);
            if (
                !/^[dgimsuvy]*$/.test(flags) ||
                new Set(flags).size !== flags.length ||
                (flags.includes("u") && flags.includes("v"))
            )
                fail("Invalid regular expression flags", flagStart);
            try {
                validateRegExpPattern(pattern, flags);
            } catch {
                fail("Invalid regular expression pattern", start);
            }
            push("regexp", start);
            tokens[tokens.length - 1]!.pattern = pattern;
            tokens[tokens.length - 1]!.flags = flags;
            continue;
        }
        if (source.startsWith("?.", i) && !/[0-9]/.test(source[i + 2] ?? "")) {
            i += 2;
            push("punct", start);
            continue;
        }
        const op = [
            ">>>=",
            "===",
            "!==",
            "**=",
            "&&=",
            "||=",
            "??=",
            "<<=",
            ">>=",
            ">>>",
            "...",
            "==",
            "!=",
            "<=",
            ">=",
            "&&",
            "||",
            "??",
            "++",
            "--",
            "+=",
            "-=",
            "*=",
            "/=",
            "%=",
            "&=",
            "|=",
            "^=",
            "<<",
            ">>",
            "=>",
            "**",
        ].find((op) => source.startsWith(op, i));
        if (op) {
            i += op.length;
            push("punct", start);
            continue;
        }
        if ("{}()[].;,?:+-*/%<>=!&|^~".includes(c)) {
            i++;
            push("punct", start);
            continue;
        }
        fail(`Unsupported character ${JSON.stringify(c)}`);
    }
    tokens.push({
        kind: "eof",
        text: "<eof>",
        span: { start: i, end: i },
        lineBreakBefore: lineBreak,
    });
    return tokens;
}

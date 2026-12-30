import {
    state,
    scrollBars,
    advancedTextLayout,
    selectionControlsLayout,
    styledControlsLayout,
} from "nona:internal/gui-elements";
import {
    serviceScene,
    sceneClip,
    clipScrollViewport,
    sceneAssetBase,
    measureTextProperties,
    writeSceneTextGeometry,
    copyScenePacket,
} from "nona:internal/gui-scene";

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
// Private immutable metadata, shared by leaves and the eight rectangle shapes.
const emptyLayoutValues = [];
const layoutRectangles = [[], [4], [5], [4, 5], [3], [4, 3], [5, 3], [4, 5, 3]];
// Scroll extents are the allocated direct children's right/bottom edges in
// padded content coordinates. Paint overflow (glyphs/drawing commands) does not
// affect layout. Painting and hit testing keep their border-box clip.
export function scrollGeometry(frame, props, children, xs, ys) {
    const padding = props.padding,
        width = Math.max(0, frame.width - padding[1] - padding[3]),
        height = Math.max(0, frame.height - padding[0] - padding[2]);
    let contentWidth = width,
        contentHeight = height;
    for (let i = 0; i < children.length; i++) {
        serviceScene();
        const p = state(children[i]).props;
        contentWidth = Math.max(contentWidth, xs[i * 2 + 1] + p.x + xs[i * 2]);
        contentHeight = Math.max(
            contentHeight,
            ys[i * 2 + 1] + p.y + ys[i * 2],
        );
    }
    const maxScrollX = Math.min(1048576, contentWidth - width),
        maxScrollY = Math.min(1048576, contentHeight - height),
        scrollX = clamp(props.scrollX, 0, maxScrollX),
        scrollY = clamp(props.scrollY, 0, maxScrollY),
        clip = sceneClip(
            frame.inheritedClip,
            frame.x,
            frame.y,
            frame.width,
            frame.height,
        );
    return clipScrollViewport(frame, padding, clip, {
        scrollX,
        scrollY,
        viewportWidth: width,
        viewportHeight: height,
        contentWidth,
        contentHeight,
        maxScrollX,
        maxScrollY,
    });
}
// Only normal-state content minima affect auto sizing. GTK interaction
// states must never move the scene hit box under the pointer or keyboard.
function controlMinimum(p, axis) {
    const a = p.appearance;
    const normal = a.normal || a,
        padding = normal.padding || a.padding,
        border = normal.borderWidth ?? a.borderWidth ?? 0;
    return (
        2 * border +
        (axis === 0
            ? (normal.minWidth ?? a.minWidth ?? 0) +
              (padding ? padding[1] + padding[3] : 0)
            : (normal.minHeight ?? a.minHeight ?? 0) +
              (padding ? padding[0] + padding[2] : 0))
    );
}
function stretchMinimum(p, axis) {
    const min = axis === 0 ? p.minWidth : p.minHeight,
        minimum = controlMinimum(p, axis);
    // Element padding alone never establishes a stretch minimum.
    if (!minimum) return min;
    const padding =
        axis === 0 ? p.padding[3] + p.padding[1] : p.padding[0] + p.padding[2];
    return clamp(minimum + padding, min, axis === 0 ? p.maxWidth : p.maxHeight);
}
function extent(s, axis, available, availableWidth) {
    if (s.layoutFeatures & advancedTextLayout && axis === 1)
        return textTreeHeight(s, availableWidth, available);
    const plan = s.layout;
    if (plan && plan.props === s.props && plan.version === s.version) {
        const rule = axis === 0 ? plan.width : plan.height;
        return typeof rule === "number" ? rule : rule(available);
    }
    const p = s.props,
        name = axis === 0 ? "width" : "height";
    let value = p[name];
    if (typeof value === "number" || value === "fill")
        return clamp(
            value === "fill" ? available : value,
            p[axis === 0 ? "minWidth" : "minHeight"],
            p[axis === 0 ? "maxWidth" : "maxHeight"],
        );
    serviceScene();
    // Validated padding is a frozen array with descriptor-backed indices.
    // String keys avoid allocating numeric property names in its native lookup.
    const before = p.padding[axis === 0 ? "3" : "0"],
        after = p.padding[axis === 0 ? "1" : "2"];
    if (
        s.kind === "button" ||
        s.kind === "entry" ||
        s.kind === "toggle" ||
        s.kind === "dropdown" ||
        s.kind === "list" ||
        s.kind === "textview" ||
        s.kind === "password"
    )
        value =
            axis === 0
                ? Math.min(
                      available,
                      s.kind === "entry" ||
                          s.kind === "textview" ||
                          s.kind === "password" ||
                          s.kind === "dropdown" ||
                          s.kind === "list"
                          ? 240
                          : s.kind === "button" && p.src
                            ? 146
                            : 120,
                  )
                : s.kind === "list"
                  ? 180
                  : s.kind === "textview"
                    ? 120
                    : 36;
    else if (s.kind === "text")
        value =
            axis === 0
                ? Math.max(0, available - before - after)
                : p.text.split("\n").length * p.lineHeight;
    else if (s.kind === "image" || s.kind === "drawing") value = 0;
    else {
        const along =
            (axis === 0 && s.kind === "row") ||
            (axis === 1 && s.kind === "column");
        value = 0;
        for (let i = 0; i < s.children.length; i++) {
            serviceScene();
            const n = extent(
                state(s.children[i]),
                axis,
                Math.max(0, available - before - after),
            );
            value = along ? value + n : Math.max(value, n);
        }
        if (along) value += Math.max(0, s.children.length - 1) * p.gap;
    }
    return clamp(
        (p.appearance ? Math.max(value, controlMinimum(p, axis)) : value) +
            (before + after),
        p[axis === 0 ? "minWidth" : "minHeight"],
        p[axis === 0 ? "maxWidth" : "maxHeight"],
    );
}
// Width-dependent text invalidates the old independent-axis sizing proof.
// Resolve horizontal allocation first, including row fills and cross stretch.
function textTreeHeight(s, width, available) {
    const p = s.props;
    if (typeof p.height === "number" || p.height === "fill")
        return clamp(
            p.height === "fill" ? available : p.height,
            p.minHeight,
            p.maxHeight,
        );
    const cw = Math.max(0, width - p.padding["1"] - p.padding["3"]),
        vertical = p.padding["0"] + p.padding["2"];
    if (s.kind === "text")
        return clamp(
            measureTextProperties(p, cw).lineCount * p.lineHeight + vertical,
            p.minHeight,
            p.maxHeight,
        );
    const widths = [],
        row = s.kind === "row";
    let used = Math.max(0, s.children.length - 1) * p.gap,
        fills = 0;
    for (const child of s.children) {
        const c = state(child),
            q = c.props;
        const w =
            row && q.width === "fill"
                ? 0
                : !row &&
                    p.align === "stretch" &&
                    (q.width === undefined || q.width === "auto")
                  ? clamp(
                        cw,
                        q.appearance ? stretchMinimum(q, 0) : q.minWidth,
                        q.maxWidth,
                    )
                  : extent(c, 0, cw);
        widths.push(w);
        if (row && q.width === "fill") fills++;
        else used += w;
    }
    let height = 0;
    for (let i = 0; i < s.children.length; i++) {
        const c = state(s.children[i]),
            q = c.props;
        const w =
            row && q.width === "fill"
                ? clamp(Math.max(0, cw - used) / fills, q.minWidth, q.maxWidth)
                : widths[i];
        const h = extent(c, 1, Math.max(0, available - vertical), w);
        height = s.kind === "column" ? height + h : Math.max(height, h);
    }
    if (s.kind === "column")
        height += Math.max(0, s.children.length - 1) * p.gap;
    return clamp(height + vertical, p.minHeight, p.maxHeight);
}
function rgba(value) {
    return [
        parseInt(value.slice(1, 3), 16) / 255,
        parseInt(value.slice(3, 5), 16) / 255,
        parseInt(value.slice(5, 7), 16) / 255,
        value.length === 9 ? parseInt(value.slice(7, 9), 16) / 255 : 1,
    ];
}

// A normal render establishes these rules from private validated state. Fold
// only extents independent of available space, retaining the original operation
// order (including padding and clamps) in every variable rule. Text-only edits
// can change line count only when height is numeric/fill; native control edits
// do not affect intrinsic sizing, except adding/removing a button image.
// Other property/tree edits build a new plan.
function measureRule(s, children, axis, lines) {
    // Keep fixed rules outside the closure-producing function. The managed
    // compiler allocates captured bindings on entry, even for an early return.
    const p = s.props,
        value = p[axis === 0 ? "width" : "height"],
        min = p[axis === 0 ? "minWidth" : "minHeight"],
        max = p[axis === 0 ? "maxWidth" : "maxHeight"];
    if (typeof value === "number" || value === "fill") {
        return value === "fill"
            ? fillMeasureRule(min, max)
            : clamp(value, min, max);
    }
    const before = p.padding[axis === 0 ? "3" : "0"],
        after = p.padding[axis === 0 ? "1" : "2"];
    if (
        s.kind === "button" ||
        s.kind === "entry" ||
        s.kind === "toggle" ||
        s.kind === "dropdown" ||
        s.kind === "list" ||
        s.kind === "textview" ||
        s.kind === "password"
    ) {
        if (axis === 1)
            return clamp(
                Math.max(
                    p.appearance ? controlMinimum(p, axis) : -Infinity,
                    s.kind === "list" ? 180 : s.kind === "textview" ? 120 : 36,
                ) +
                    (before + after),
                min,
                max,
            );
        return controlMeasureRule(
            s.kind === "entry" ||
                s.kind === "textview" ||
                s.kind === "password" ||
                s.kind === "dropdown" ||
                s.kind === "list"
                ? 240
                : s.kind === "button" && p.src
                  ? 146
                  : 120,
            before + after,
            min,
            max,
            p.appearance ? controlMinimum(p, axis) : -Infinity,
        );
    }
    if (s.kind === "text")
        return axis === 0
            ? textMeasureRule(before, after, min, max)
            : clamp(lines * p.lineHeight + (before + after), min, max);
    if (s.kind === "image" || s.kind === "drawing")
        return clamp(0 + (before + after), min, max);
    return containerMeasureRule(s, children, axis, before, after, min, max);
}
// Share only a rule with no captured inputs or mutable state. Constrained fill
// and intrinsic rules retain their exact private numeric inputs per plan.
function defaultFill(available) {
    return clamp(available, 0, 1048576);
}
function fillMeasureRule(min, max) {
    return min === 0 && 1 / min === Infinity && max === 1048576
        ? defaultFill
        : constrainedFillMeasureRule(min, max);
}
function constrainedFillMeasureRule(min, max) {
    return (available) => clamp(available, min, max);
}
function controlMeasureRule(limit, padding, min, max, minimum) {
    return (available) =>
        clamp(
            Math.max(minimum, Math.min(available, limit)) + padding,
            min,
            max,
        );
}
function textMeasureRule(before, after, min, max) {
    return before === 0 &&
        1 / before === Infinity &&
        after === 0 &&
        1 / after === Infinity &&
        min === 0 &&
        1 / min === Infinity &&
        max === 1048576
        ? defaultTextWidth
        : paddedTextMeasureRule(before, after, min, max);
}
function defaultTextWidth(available) {
    return clamp(Math.max(0, available - 0 - 0) + (0 + 0), 0, 1048576);
}
function paddedTextMeasureRule(before, after, min, max) {
    return (available) =>
        clamp(
            Math.max(0, available - before - after) + (before + after),
            min,
            max,
        );
}
function containerMeasureRule(s, children, axis, before, after, min, max) {
    let variable = false;
    const rules = [],
        along =
            (axis === 0 && s.kind === "row") ||
            (axis === 1 && s.kind === "column"),
        gap = Math.max(0, children.length - 1) * s.props.gap;
    for (let i = 0; i < children.length; i++) {
        serviceScene();
        const c = children[i],
            rule = axis === 0 ? c.width : c.height;
        if (typeof rule !== "number") variable = true;
        rules.push(rule);
    }
    // Do not enter a closure factory for a constant aggregate: the compiler
    // creates captured cells on entry even when no closure escapes.
    if (!variable) {
        let size = 0;
        for (let i = 0; i < rules.length; i++) {
            serviceScene();
            const rule = rules[i];
            size = along ? size + rule : Math.max(size, rule);
        }
        if (along) size += gap;
        return clamp(size + (before + after), min, max);
    }
    return variableMeasureRule(rules, along, gap, before, after, min, max);
}
function variableMeasureRule(rules, along, gap, before, after, min, max) {
    return (available) => {
        let size = 0;
        for (let i = 0; i < rules.length; i++) {
            serviceScene();
            const rule = rules[i],
                n =
                    typeof rule === "number"
                        ? rule
                        : rule(Math.max(0, available - before - after));
            size = along ? size + n : Math.max(size, n);
        }
        if (along) size += gap;
        return clamp(size + (before + after), min, max);
    };
}

// Cache the normal layout's exact size/offset pairs. An axis independent of
// available space needs no new sizing/cursor traversal; otherwise evaluate its
// rules only when that available dimension changes. Never update the cache in
// a candidate: earlier scenes and failed transactions retain their own data.
function placementRule(s, children, axis, initial, available) {
    const p = s.props,
        along = axis === 0 ? s.kind === "row" : s.kind === "column",
        name = axis === 0 ? "width" : "height",
        maxName = axis === 0 ? "maxWidth" : "maxHeight";
    let fills = 0,
        variable = along
            ? p.justify !== "start"
            : p.align === "center" || p.align === "end";
    const rules = [];
    for (let i = 0; i < children.length; i++) {
        serviceScene();
        const c = children[i],
            q = c.s.props;
        if (along && q[name] === "fill") {
            fills++;
            variable = true;
            rules.push(null);
            continue;
        }
        const rule =
            !along &&
            p.align === "stretch" &&
            (q[name] === undefined || q[name] === "auto")
                ? fillMeasureRule(
                      q.appearance
                          ? stretchMinimum(q, axis)
                          : axis === 0
                            ? q.minWidth
                            : q.minHeight,
                      q[maxName],
                  )
                : axis === 0
                  ? c.width
                  : c.height;
        if (typeof rule !== "number") variable = true;
        rules.push(rule);
    }
    // Only variable placement needs the larger captured environment. Fixed
    // placement retains one immutable array, without boxing traversal locals.
    return variable
        ? variablePlacementRule(
              s,
              children,
              axis,
              initial,
              available,
              rules,
              fills,
          )
        : initial;
}
function variablePlacementRule(
    s,
    children,
    axis,
    initial,
    available,
    rules,
    fills,
) {
    const p = s.props,
        along = axis === 0 ? s.kind === "row" : s.kind === "column";
    if (!fills && (!along || p.justify === "start"))
        return simplePlacementRule(p, along, initial, available, rules);
    return filledPlacementRule(
        s,
        children,
        axis,
        initial,
        available,
        rules,
        fills,
    );
}
function simplePlacementRule(p, along, initial, available, rules) {
    return (space) => {
        if (space === available) return initial;
        const values = [];
        let cursor = 0;
        for (let i = 0; i < rules.length; i++) {
            serviceScene();
            const rule = rules[i],
                size = typeof rule === "number" ? rule : rule(space),
                offset = along
                    ? cursor
                    : p.align === "center"
                      ? Math.max(0, space - size) / 2
                      : p.align === "end"
                        ? Math.max(0, space - size)
                        : 0;
            values.push(size, offset);
            if (along) cursor += size + p.gap;
        }
        return values;
    };
}
function filledPlacementRule(
    s,
    children,
    axis,
    initial,
    available,
    rules,
    fills,
) {
    const p = s.props,
        along = axis === 0 ? s.kind === "row" : s.kind === "column",
        minName = axis === 0 ? "minWidth" : "minHeight",
        maxName = axis === 0 ? "maxWidth" : "maxHeight",
        gap = Math.max(0, children.length - 1) * p.gap;
    return (space) => {
        if (space === available) return initial;
        const values = [];
        let used = gap;
        for (let i = 0; i < rules.length; i++) {
            serviceScene();
            const rule = rules[i],
                n =
                    rule === null
                        ? 0
                        : typeof rule === "number"
                          ? rule
                          : rule(space);
            values.push(n, 0);
            if (along && rule !== null) used += n;
        }
        if (fills)
            for (let i = 0; i < rules.length; i++) {
                serviceScene();
                if (rules[i] === null) {
                    const q = children[i].s.props;
                    values[i * 2] = clamp(
                        Math.max(0, space - used) / fills,
                        q[minName],
                        q[maxName],
                    );
                }
            }
        let cursor = 0;
        if (along && p.justify !== "start") {
            let total = gap;
            for (let i = 0; i < rules.length; i++) {
                serviceScene();
                total += values[i * 2];
            }
            const remaining = Math.max(0, space - total);
            cursor = p.justify === "center" ? remaining / 2 : remaining;
        }
        for (let i = 0; i < rules.length; i++) {
            serviceScene();
            const size = values[i * 2];
            values[i * 2 + 1] = along
                ? cursor
                : p.align === "center"
                  ? Math.max(0, space - size) / 2
                  : p.align === "end"
                    ? Math.max(0, space - size)
                    : 0;
            if (along) cursor += size + p.gap;
        }
        return values;
    };
}
function sameMeasureRule(a, b) {
    return a === b && (a !== 0 || 1 / a === 1 / b);
}
function sameMeasureRules(prior, children) {
    if (prior.length !== children.length) return false;
    for (let i = 0; i < children.length; i++) {
        serviceScene();
        if (
            !sameMeasureRule(prior[i].width, children[i].width) ||
            !sameMeasureRule(prior[i].height, children[i].height)
        )
            return false;
    }
    return true;
}
function layoutNode(element, s, reusable, children, xs, ys, cw, ch, lines) {
    const p = s.props;
    // Full layout already visits every child for paint and current geometry.
    // Reuse only immutable rules whose exact property snapshot and child rules
    // still match. This cache owns no bounds, packet spans or control state;
    // even a failed candidate may safely retain its independently valid rules.
    if (reusable && s.layout && s.layout.props === p) return s.layout;
    // A replacement child plan may have exactly the same sizing rules. The
    // parent's aggregate reads only those rules and its own immutable props;
    // it owns no child frames or child-plan identity. Placement still rebuilds
    // from current children/constraints, and the new plan keeps those children.
    // Only leaves omit children. Non-leaf callers supply both placement axes
    // and text callers supply their line count; avoid default-argument work
    // on every entry, including the cached-plan return above.
    const nodes = children || emptyLayoutValues,
        measures =
            s.layout &&
            s.layout.props === p &&
            sameMeasureRules(s.layout.children, nodes)
                ? s.layout
                : null;
    const clipped =
        p.clip ||
        p.scroll ||
        s.kind === "drawing" ||
        s.kind === "image" ||
        s.kind === "text";
    const rects =
        layoutRectangles[
            (p.background !== "#00000000" ? 1 : 0) +
                (p.borderWidth ? 2 : 0) +
                (clipped ? 4 : 0)
        ];
    return (s.layout = {
        element,
        s,
        props: p,
        version: s.version,
        children: nodes,
        rects,
        width: measures ? measures.width : measureRule(s, nodes, 0, lines),
        height: measures ? measures.height : measureRule(s, nodes, 1, lines),
        xs: nodes.length ? placementRule(s, nodes, 0, xs, cw) : null,
        ys: nodes.length ? placementRule(s, nodes, 1, ys, ch) : null,
    });
}

function plannedScene(root, width, height, retained, previous) {
    const plan = retained.layoutPlan;
    if (plan.element !== root) return null;
    const certificate = retained.structure.get(root),
        certified = certificate && certificate.version === plan.s.version;
    const packet = copyScenePacket(previous);
    const scalars = new Float64Array(packet.buffer, 640, previous[10] * 16),
        bounds = [],
        controlBounds = [],
        textRecords = new Map(),
        scrollRecords = new Map(),
        mismatch = {},
        attachments = certified && retained.attachments ? new Map() : null;
    let count = 0;
    const move = (op, index, x, y, w, h) => {
        if (!certified && previous[160 + index * 32] !== op) throw mismatch;
        const at = 1 + index * 16;
        scalars[at] = x;
        scalars[at + 1] = y;
        if (op !== 9) {
            scalars[at + 2] = w;
            scalars[at + 3] = h;
        }
    };
    // Keep the cursor local to each visit rather than reading/writing a shared
    // captured cell for every command and child.
    const visitPlan = (node, x, y, w, h, inheritedClip, count) => {
        serviceScene();
        const s = node.s,
            p = s.props,
            element = node.element,
            kind = s.kind,
            children = node.children;
        if (!certified) {
            const topology = retained.structure.get(element);
            if (!topology || topology.children !== s.children) throw mismatch;
        }
        x += p.x;
        y += p.y;
        const clip =
                p.clip || p.scroll
                    ? sceneClip(inheritedClip, x, y, w, h)
                    : inheritedClip,
            frame = { element, x, y, width: w, height: h, inheritedClip },
            first = count;
        bounds.push(frame);
        if (p.scroll && !children.length)
            frame.viewport = scrollGeometry(frame, p, [], [], []);
        if (
            kind === "button" ||
            kind === "entry" ||
            kind === "toggle" ||
            kind === "dropdown" ||
            kind === "list" ||
            kind === "textview" ||
            kind === "password"
        ) {
            frame.control = s;
            frame.clip = clip;
            controlBounds.push(frame);
            if (attachments) {
                const old = retained.attachments.get(s.id);
                if (!old || old.element !== element) throw mismatch;
                frame.epoch = old.epoch;
                frame.previousProps = old.props;
                attachments.set(
                    s.id,
                    old.props === p
                        ? old
                        : {
                              element,
                              epoch: old.epoch,
                              props: p,
                          },
                );
            }
        }
        if (!certified && previous[160 + count * 32] !== 1) throw mismatch;
        count++;
        for (let i = 0; i < node.rects.length; i++)
            move(node.rects[i], count++, x, y, w, h);
        if (
            !children.length &&
            kind !== "text" &&
            kind !== "image" &&
            kind !== "drawing"
        ) {
            if (!certified && previous[160 + count * 32] !== 2) throw mismatch;
            return count + 1;
        }
        const padding = p.padding,
            cx = x + padding["3"],
            cy = y + padding["0"],
            cw = Math.max(0, w - padding["1"] - padding["3"]),
            ch = Math.max(0, h - padding["0"] - padding["2"]);
        if (kind === "text") {
            const old = retained.textRecords.get(element);
            if (
                !old ||
                (!certified && (old.index !== count || old.first !== first))
            )
                throw mismatch;
            if (
                writeSceneTextGeometry(
                    packet,
                    count,
                    old.count,
                    cx,
                    cy,
                    cw,
                    ch,
                    p.lineHeight,
                )
            )
                count += old.count;
            else
                for (let i = 0; i < old.count; i++) {
                    serviceScene();
                    const at = 1 + count++ * 16;
                    scalars[at] = cx;
                    scalars[at + 1] = cy + i * p.lineHeight;
                    scalars[at + 2] = cw;
                    scalars[at + 3] = ch;
                }
            textRecords.set(element, {
                ...old,
                bounds: frame,
                clip,
                inheritedClip,
                props: p,
            });
        }
        if (kind === "image" && p.src) move(7, count++, cx, cy, cw, ch);
        if (kind === "drawing")
            for (let i = 0; i < p.commands.length; i++) {
                serviceScene();
                const d = p.commands[i];
                if (d.op === "line")
                    move(
                        8,
                        count++,
                        cx + d.x1,
                        cy + d.y1,
                        cx + d.x2,
                        cy + d.y2,
                    );
                else if (d.op === "circle")
                    move(9, count++, cx + d.x, cy + d.y);
                else
                    move(
                        d.op === "fillRect" ? 4 : 5,
                        count++,
                        cx + d.x,
                        cy + d.y,
                        d.width,
                        d.height,
                    );
            }
        if (children.length) {
            const xs = typeof node.xs === "function" ? node.xs(cw) : node.xs,
                ys = typeof node.ys === "function" ? node.ys(ch) : node.ys;
            if (p.scroll)
                frame.viewport = scrollGeometry(frame, p, s.children, xs, ys);
            for (let i = 0; i < children.length; i++) {
                const child = children[i],
                    dx = xs[i * 2 + 1],
                    dy = ys[i * 2 + 1];
                count = visitPlan(
                    child,
                    cx + dx - (p.scroll ? frame.viewport.scrollX : 0),
                    cy + dy - (p.scroll ? frame.viewport.scrollY : 0),
                    xs[i * 2],
                    ys[i * 2],
                    clip,
                    count,
                );
                const text =
                    child.s.kind === "text" && textRecords.get(child.element);
                if (text) {
                    text.originX = cx + dx;
                    text.originY = cy + dy;
                }
            }
        }
        const region = retained.scrollRecords.get(element);
        if (region) scrollRecords.set(element, { ...region, frame });
        if (p.scroll && children.length) {
            const bars = scrollBars(frame);
            for (let i = 0; i < bars.length; i++) {
                const r = bars[i];
                move(4, count++, r[0], r[1], r[2], r[3]);
            }
        }
        if (!certified && previous[160 + count * 32] !== 2) throw mismatch;
        return count + 1;
    };
    try {
        const p = plan.s.props;
        count = visitPlan(
            plan,
            0,
            0,
            clamp(
                typeof p.width === "number" ? p.width : width,
                p.minWidth,
                p.maxWidth,
            ),
            clamp(
                typeof p.height === "number" ? p.height : height,
                p.minHeight,
                p.maxHeight,
            ),
            { x: 0, y: 0, width, height },
            0,
        );
        if (
            bounds.length !== retained.structure.size ||
            count !== previous[10] - retained.controlCount
        )
            return null;
    } catch (error) {
        if (error === mismatch) return null;
        throw error;
    }
    return {
        packet,
        bounds,
        controlBounds,
        textRecords,
        drawCount: count,
        scrollRecords,
        structure: retained.structure,
        layoutPlan: plan,
        attachments,
        attachmentsSource: retained.attachments,
    };
}
// Membership is established by construction, not rediscovered on each edit.
// A still-current immutable plan certifies every descendant. Retained text can
// shift later records; its committed metadata gives the exact prefix shift.
function fullSceneSpan(source, element, s, assets) {
    const old = source && source.retained,
        span = old && old.structure.get(element);
    if (!span || !s.layout) return null;
    if (span.version !== s.version) return null;
    if (old.executable !== null && old.executable !== sceneAssetBase(assets))
        return null;
    const text = old.textRecords.get(element),
        frame = text ? text.bounds : old.bounds[span.start];
    return {
        span,
        frame,
        first: span.first + fullSceneShift(source, span.start),
        after: span.after + fullSceneShift(source, span.end),
    };
}
function fullSceneShift(source, position) {
    if (!source.shifts) {
        const shifts = new Int32Array(source.retained.bounds.length + 1);
        let first = Infinity;
        if (source.props)
            for (const [key] of source.props) {
                serviceScene();
                const text = source.retained.textRecords.get(key);
                if (text) {
                    const original = source.retained.structure.get(key);
                    const delta = text.after - original.after;
                    // Nonzero marker distinguishes a zero cumulative shift
                    // from no override. Draw counts are bounded by 16384.
                    shifts[original.start] = delta + 32768;
                    if (delta) first = Math.min(first, original.start);
                }
            }
        source.shifts = shifts;
        source.shiftStart = first;
    }
    if (position <= source.shiftStart) return 0;
    if (!source.prefixShifts) {
        const prefix = new Int32Array(source.shifts.length);
        let shift = 0;
        for (let i = 0; i < prefix.length; i++) {
            serviceScene();
            prefix[i] = shift;
            const marker = source.shifts[i];
            if (marker) shift = marker - 32768;
        }
        // Publish only a complete index: service failure can retain a spare.
        source.prefixShifts = prefix;
    }
    return source.prefixShifts[position];
}
export function scene(
    root,
    width,
    height,
    retained = null,
    previous = null,
    writer = null,
    layered = false,
) {
    const rootState = root && state(root),
        features = rootState ? rootState.layoutFeatures : 0;
    // Pointer regions are rebuilt from the same complete layout as their paint.
    // Existing geometry-only certificates describe draw/control records only.
    if (
        retained &&
        (layered ||
            retained.layered ||
            features ||
            retained.pointerCount ||
            retained.hasSelection)
    )
        return null;
    if (features || layered) writer = null;
    if (retained && retained.layoutPlan) {
        const result = plannedScene(root, width, height, retained, previous);
        if (result) return result;
    }
    const commands = [],
        bounds = [],
        controlBounds = [];
    const textRecords = new Map(),
        scrollRecords = new Map(),
        structure = retained ? retained.structure : new Map();
    const committedProps = writer ? new Map() : null;
    const hitOrder = layered ? [] : null;
    let count = 0,
        elements = 0,
        layoutPlan = null;
    const packet = retained ? new Uint32Array(previous.length) : null;
    if (packet) packet.set(previous);
    const scalars = packet
        ? new Float64Array(packet.buffer, 640, previous[10] * 16)
        : null;
    // Only the native geometry-event path supplies a retained scene: every
    // content/tree transaction has already committed or rolled back. Check the
    // exact tree identity as well; no geometry is reused from the old viewport.
    const mismatch = {};
    const push = (op, args, text, family, font) => {
        if (writer) {
            writer.push(op, args, text, family, font);
            count++;
            return;
        }
        serviceScene();
        if (count >= 16384)
            throw new RangeError("GUI scene command capacity exceeded");
        if (packet) {
            const word = 160 + count * 32;
            if (previous[word] !== op) throw mismatch;
            const n = args ? (op === 9 ? 2 : Math.min(4, args.length)) : 0;
            for (let j = 0; j < n; j++) scalars[1 + count * 16 + j] = args[j];
            count++;
            return;
        }
        const command = {
            op,
            args: args || [],
            text: text || "",
            family: family || "",
            font: font || "",
        };
        commands.push(command);
        count++;
        return command;
    };
    // Reflow changes at most four coordinates of each proven draw command.
    // Pass scalars directly: even a short array/spread allocates on the AOT path.
    const move = (op, x, y, w, h) => {
        serviceScene();
        if (count >= 16384)
            throw new RangeError("GUI scene command capacity exceeded");
        if (previous[160 + count * 32] !== op) throw mismatch;
        const at = 1 + count++ * 16;
        scalars[at] = x;
        scalars[at + 1] = y;
        if (op !== 9) {
            scalars[at + 2] = w;
            scalars[at + 3] = h;
        }
    };
    const visit = (element, x, y, w, h, inheritedClip, s) => {
        const output = writer,
            p = s.props,
            prior = s.layout,
            kind = s.kind,
            children = s.children;
        let reusable = prior && prior.children.length === children.length;
        if (retained) {
            const topology = retained.structure.get(element);
            if (!topology || topology.children !== children) throw mismatch;
        }
        elements++;
        x += p.x;
        y += p.y;
        let clip = inheritedClip;
        if (p.clip || p.scroll) clip = sceneClip(clip, x, y, w, h);
        let source = output,
            old = output && fullSceneSpan(output, element, s, output.assets);
        if (!old && output && output.spare) {
            old = fullSceneSpan(output.spare, element, s, output.assets);
            if (old) source = output.spare;
        }
        if (
            old &&
            old.frame.x === x &&
            old.frame.y === y &&
            old.frame.width === w &&
            old.frame.height === h &&
            old.frame.inheritedClip.x === inheritedClip.x &&
            old.frame.inheritedClip.y === inheritedClip.y &&
            old.frame.inheritedClip.width === inheritedClip.width &&
            old.frame.inheritedClip.height === inheritedClip.height
        ) {
            // Copy body records only. Control reconciliation still uses live
            // properties and attachment epochs, including native input changes.
            const span = old.span,
                shift = count - old.first,
                boundShift = bounds.length - span.start,
                // fullSceneSpan resolved both ends already. Any interior
                // nonzero shift therefore has a complete prefix index too.
                shifts = source.prefixShifts;
            output.copyRecords(source.previous, old.first, old.after);
            for (let i = span.start; i < span.end; i++) {
                serviceScene();
                const geometry = source.retained.bounds[i],
                    key = geometry.element,
                    entry = source.retained.structure.get(key),
                    text = source.retained.textRecords.get(key),
                    current = text ? text.bounds : geometry,
                    first =
                        entry.first +
                        (shifts ? shifts[entry.start] : 0) +
                        shift,
                    after =
                        entry.after + (shifts ? shifts[entry.end] : 0) + shift,
                    // Geometry is immutable after publication. Only native
                    // control frames receive per-transaction staging fields.
                    frame = current.control
                        ? {
                              element: key,
                              x: current.x,
                              y: current.y,
                              width: current.width,
                              height: current.height,
                              inheritedClip: current.inheritedClip,
                              viewport: current.viewport,
                              control: current.control,
                              clip: current.clip,
                          }
                        : current;
                structure.set(
                    key,
                    !boundShift &&
                        first === entry.first &&
                        after === entry.after
                        ? entry
                        : {
                              children: entry.children,
                              version: entry.version,
                              first,
                              after,
                              start: entry.start + boundShift,
                              end: entry.end + boundShift,
                          },
                );
                const props = source.props && source.props.get(key);
                if (props) committedProps.set(key, props);
                const region = source.retained.scrollRecords.get(key);
                if (region) scrollRecords.set(key, region);
                bounds.push(frame);
                if (frame.control) controlBounds.push(frame);
                if (text)
                    textRecords.set(
                        key,
                        output.copyText(source.previous, text, shift),
                    );
                else if (!frame.control) {
                    const child = state(key);
                    if (child.kind === "image" && child.props.src)
                        output.copyImage(
                            source.previous,
                            first - shift + 1 + child.layout.rects.length,
                            shift,
                        );
                }
            }
            count += old.after - old.first;
            return s.layout;
        }
        const frame = {
                element,
                x,
                y,
                width: w,
                height: h,
                inheritedClip,
                first: count,
                start: bounds.length,
                children,
                version: s.version,
            },
            first = count;
        bounds.push(frame);
        if (p.scroll && !children.length)
            frame.viewport = scrollGeometry(frame, p, [], [], []);
        if (!retained) structure.set(element, frame);
        if (
            kind === "button" ||
            kind === "entry" ||
            kind === "toggle" ||
            kind === "dropdown" ||
            kind === "list" ||
            kind === "textview" ||
            kind === "password"
        ) {
            frame.control = s;
            frame.clip = clip;
            controlBounds.push(frame);
        }
        if (layered) {
            // Clip before covering logical pixels so disjoint regions stay
            // empty. GTK, the pointer packet and managed routing share it.
            frame.visible = deviceBounds(
                sceneClip(inheritedClip, x, y, w, h),
                1,
            );
            if (frame.control || p.pointerEvents)
                hitOrder.push({ element, region: frame.visible });
            if (p.pointerEvents) push(15);
            else if (p.scroll && !frame.control) {
                // Wheel-only hit. A passive viewport must not intercept
                // clicks or hover on a native sibling underneath it.
                const r = frame.visible;
                hitOrder.push({ element, region: r, wheelOnly: true });
                push(20, [r.x, r.y, r.width, r.height]);
            }
        }
        push(1);
        if (p.background !== "#00000000") {
            if (packet) move(4, x, y, w, h);
            else push(4, [x, y, w, h, p.radius, ...rgba(p.background)]);
        }
        if (p.borderWidth) {
            if (packet) move(5, x, y, w, h);
            else
                push(5, [
                    x,
                    y,
                    w,
                    h,
                    p.radius,
                    p.borderWidth,
                    ...rgba(p.borderColor),
                ]);
        }
        if (
            p.clip ||
            p.scroll ||
            kind === "drawing" ||
            kind === "image" ||
            kind === "text"
        ) {
            if (packet) move(3, x, y, w, h);
            else push(3, [x, y, w, h, p.radius]);
        }
        if (
            !children.length &&
            kind !== "text" &&
            kind !== "image" &&
            kind !== "drawing"
        ) {
            push(2);
            if (layered && frame.control) push(10);
            if (retained) return null;
            frame.after = count;
            frame.end = bounds.length;
            return layoutNode(element, s, reusable);
        }
        const padding = p.padding,
            cx = x + padding["3"],
            cy = y + padding["0"];
        const cw = Math.max(0, w - padding["1"] - padding["3"]),
            ch = Math.max(0, h - padding["0"] - padding["2"]);
        if (kind === "text") {
            if (packet) {
                const old = retained.textRecords.get(element),
                    index = count;
                if (!old || old.index !== index) throw mismatch;
                if (
                    !writeSceneTextGeometry(
                        packet,
                        index,
                        old.count,
                        cx,
                        cy,
                        cw,
                        ch,
                        p.lineHeight,
                    )
                )
                    for (let i = 0; i < old.count; i++) {
                        serviceScene();
                        const at = 1 + (index + i) * 16;
                        scalars[at] = cx;
                        scalars[at + 1] = cy + i * p.lineHeight;
                        scalars[at + 2] = cw;
                        scalars[at + 3] = ch;
                    }
                count += old.count;
                textRecords.set(element, {
                    ...old,
                    first,
                    bounds: frame,
                    clip,
                    inheritedClip,
                    props: p,
                });
            } else if (output) {
                const color = rgba(p.color),
                    record = output.text(p, [
                        cx,
                        cy,
                        cw,
                        ch,
                        p.fontSize,
                        p.lineHeight,
                        p.fontWeight,
                        ...color,
                    ]);
                textRecords.set(element, {
                    ...record,
                    first,
                    bounds: frame,
                    clip,
                    inheritedClip,
                    props: p,
                });
                count += record.count;
            } else {
                const advanced = s.layoutFeatures & advancedTextLayout,
                    lines = advanced ? [p.text] : p.text.split("\n"),
                    color = rgba(p.color),
                    records = [];
                textRecords.set(element, {
                    index: count,
                    records,
                    first,
                    bounds: frame,
                    clip,
                    inheritedClip,
                    props: p,
                    advanced,
                });
                // The packet seeds all records from the first complete line.
                // Later entries need only their exact Y; keep per-line command
                // order, capacity checks and construction service opportunities.
                records.push(
                    push(
                        6,
                        [
                            cx,
                            cy,
                            cw,
                            ch,
                            p.fontSize,
                            p.lineHeight,
                            p.fontWeight,
                            ...color,
                        ],
                        lines[0],
                        p.fontFamily,
                        p.font || "",
                    ),
                );
                for (let i = 1; i < lines.length; i++) {
                    serviceScene();
                    if (count >= 16384)
                        throw new RangeError(
                            "GUI scene command capacity exceeded",
                        );
                    const line = { op: 6, y: cy + i * p.lineHeight };
                    records.push(line);
                    commands.push(line);
                    count++;
                }
            }
        }
        if (kind === "image" && p.src) {
            if (packet) move(7, cx, cy, cw, ch);
            else
                push(
                    7,
                    [
                        cx,
                        cy,
                        cw,
                        ch,
                        ["contain", "cover", "stretch"].indexOf(p.imageFit),
                    ],
                    p.src,
                );
        }
        if (kind === "drawing")
            for (let i = 0; i < p.commands.length; i++) {
                const d = p.commands[i];
                if (d.op === "line") {
                    if (packet)
                        move(8, cx + d.x1, cy + d.y1, cx + d.x2, cy + d.y2);
                    else
                        push(8, [
                            cx + d.x1,
                            cy + d.y1,
                            cx + d.x2,
                            cy + d.y2,
                            d.lineWidth,
                            ...rgba(d.color),
                        ]);
                } else if (d.op === "circle") {
                    if (packet) move(9, cx + d.x, cy + d.y);
                    else
                        push(9, [
                            cx + d.x,
                            cy + d.y,
                            d.radius,
                            ...rgba(d.color),
                        ]);
                } else {
                    if (packet)
                        move(
                            d.op === "fillRect" ? 4 : 5,
                            cx + d.x,
                            cy + d.y,
                            d.width,
                            d.height,
                        );
                    else
                        push(d.op === "fillRect" ? 4 : 5, [
                            cx + d.x,
                            cy + d.y,
                            d.width,
                            d.height,
                            d.radius,
                            ...(d.op === "strokeRect" ? [d.lineWidth] : []),
                            ...rgba(d.color),
                        ]);
                }
            }
        const childPlans = children.length ? [] : emptyLayoutValues,
            xs = children.length ? [] : emptyLayoutValues,
            ys = children.length ? [] : emptyLayoutValues;
        if (children.length) {
            const row = kind === "row",
                column = kind === "column";
            let used = Math.max(0, children.length - 1) * p.gap,
                fills = 0;
            const sizes = [];
            for (let i = 0; i < children.length; i++) {
                // Fixed sizes and fill/stretch may skip intrinsic measurement.
                serviceScene();
                const childState = state(children[i]),
                    q = childState.props;
                // Main-axis fill is assigned below; cross-axis stretch supersedes
                // intrinsic size. Do not recursively measure values we discard.
                const sw =
                        row && q.width === "fill"
                            ? 0
                            : !row &&
                                p.align === "stretch" &&
                                (q.width === undefined || q.width === "auto")
                              ? clamp(
                                    cw,
                                    q.appearance
                                        ? stretchMinimum(q, 0)
                                        : q.minWidth,
                                    q.maxWidth,
                                )
                              : extent(childState, 0, cw),
                    sh =
                        column && q.height === "fill"
                            ? 0
                            : !column &&
                                p.align === "stretch" &&
                                (q.height === undefined || q.height === "auto")
                              ? clamp(
                                    ch,
                                    q.appearance
                                        ? stretchMinimum(q, 1)
                                        : q.minHeight,
                                    q.maxHeight,
                                )
                              : extent(childState, 1, ch, sw);
                // One flat scratch array retains each validated state and size;
                // later passes need neither a WeakMap lookup nor a pair per child.
                sizes.push(childState, sw, sh);
                if (row || column) {
                    if (q[row ? "width" : "height"] === "fill") fills++;
                    else used += row ? sw : sh;
                }
            }
            if (fills)
                for (let i = 0; i < children.length; i++) {
                    serviceScene();
                    const q = sizes[i * 3].props,
                        axis = row ? 0 : 1;
                    if (q[row ? "width" : "height"] === "fill") {
                        sizes[i * 3 + 1 + axis] = clamp(
                            Math.max(0, (row ? cw : ch) - used) / fills,
                            q[row ? "minWidth" : "minHeight"],
                            q[row ? "maxWidth" : "maxHeight"],
                        );
                    }
                }
            if (s.layoutFeatures & advancedTextLayout && row && fills)
                for (let i = 0; i < children.length; i++) {
                    const c = sizes[i * 3],
                        q = c.props;
                    if (
                        c.layoutFeatures & advancedTextLayout &&
                        q.width === "fill" &&
                        typeof q.height !== "number" &&
                        q.height !== "fill" &&
                        !(
                            p.align === "stretch" &&
                            (q.height === undefined || q.height === "auto")
                        )
                    )
                        sizes[i * 3 + 2] = extent(c, 1, ch, sizes[i * 3 + 1]);
                }
            let cursor = 0;
            if ((row || column) && p.justify !== "start") {
                let total = Math.max(0, children.length - 1) * p.gap;
                for (let i = 0; i < children.length; i++) {
                    serviceScene();
                    total += sizes[i * 3 + (row ? 1 : 2)];
                }
                const remaining = Math.max(0, (row ? cw : ch) - total);
                cursor = p.justify === "center" ? remaining / 2 : remaining;
            }
            for (let i = 0; i < children.length; i++) {
                const sw = sizes[i * 3 + 1],
                    sh = sizes[i * 3 + 2],
                    dx = row
                        ? cursor
                        : p.align === "center"
                          ? Math.max(0, cw - sw) / 2
                          : p.align === "end"
                            ? Math.max(0, cw - sw)
                            : 0,
                    dy = column
                        ? cursor
                        : p.align === "center"
                          ? Math.max(0, ch - sh) / 2
                          : p.align === "end"
                            ? Math.max(0, ch - sh)
                            : 0;
                xs.push(sw, dx);
                ys.push(sh, dy);
                cursor += (row ? sw : sh) + p.gap;
            }
            if (p.scroll)
                frame.viewport = scrollGeometry(frame, p, children, xs, ys);
            for (let i = 0; i < children.length; i++) {
                const child = children[i],
                    childState = sizes[i * 3],
                    sw = xs[i * 2],
                    sh = ys[i * 2],
                    dx = xs[i * 2 + 1],
                    dy = ys[i * 2 + 1];
                const childPlan = visit(
                    child,
                    cx + dx - (p.scroll ? frame.viewport.scrollX : 0),
                    cy + dy - (p.scroll ? frame.viewport.scrollY : 0),
                    sw,
                    sh,
                    clip,
                    childState,
                );
                if (!retained) {
                    if (reusable && childPlan !== prior.children[i])
                        reusable = false;
                    childPlans.push(childPlan);
                }
                const text =
                    childState.kind === "text" && textRecords.get(child);
                if (text) {
                    // Preserve the operations used by full layout, rather than
                    // adding deltas to rounded coordinates on successive scrolls.
                    text.originX = cx + dx;
                    text.originY = cy + dy;
                }
            }
        }
        if (p.scroll && !frame.viewport)
            frame.viewport = scrollGeometry(frame, p, children, xs, ys);
        if (p.scroll && children.length) {
            const bars = scrollBars(frame);
            if (layered) {
                for (let i = 0; i < bars.length; i += 2) {
                    const r = bars[i],
                        track = deviceBounds(
                            sceneClip(clip, r[0], r[1], r[2], r[3]),
                            1,
                        );
                    if (track.width && track.height) {
                        hitOrder.push({ element, region: track, axis: i / 2 });
                        push(19, [track.x, track.y, track.width, track.height]);
                    }
                }
            }
            for (let i = 0; i < bars.length; i++) {
                const r = bars[i],
                    thumb = i % 2;
                push(4, [
                    r[0],
                    r[1],
                    r[2],
                    r[3],
                    0,
                    thumb ? 0.32 : 0.85,
                    thumb ? 0.38 : 0.87,
                    thumb ? 0.46 : 0.9,
                    1,
                ]);
            }
        }
        push(2);
        const text = kind === "text" && textRecords.get(element);
        if (text) text.after = count;
        // Only leaf text paint can move without native control reconciliation
        // or recomputing descendants' layout/clips. All other shapes fall back.
        const priorRegion = retained && retained.scrollRecords.get(element);
        if (priorRegion) scrollRecords.set(element, { ...priorRegion, frame });
        else if (
            !retained &&
            p.scroll &&
            children.length &&
            children.every((child) => {
                const c = state(child);
                return c.kind === "text" && c.children.length === 0;
            })
        )
            scrollRecords.set(element, {
                children: children.slice(),
                frame,
            });
        if (retained) return null;
        frame.after = count;
        frame.end = bounds.length;
        return layoutNode(
            element,
            s,
            reusable,
            childPlans,
            xs,
            ys,
            cw,
            ch,
            text ? (output ? text.count : text.records.length) : 0,
        );
    };
    try {
        if (rootState) {
            const p = rootState.props;
            layoutPlan = visit(
                root,
                0,
                0,
                clamp(
                    typeof p.width === "number" ? p.width : width,
                    p.minWidth,
                    p.maxWidth,
                ),
                clamp(
                    typeof p.height === "number" ? p.height : height,
                    p.minHeight,
                    p.maxHeight,
                ),
                { x: 0, y: 0, width, height },
                rootState,
            );
        }
        if (
            retained &&
            (elements !== retained.structure.size ||
                count !== previous[10] - retained.controlCount)
        )
            return null;
    } catch (error) {
        if (error === mismatch) return null;
        throw error;
    }
    return {
        commands,
        layered,
        hitOrder,
        width,
        height,
        bounds,
        controlBounds,
        textRecords,
        scrollRecords,
        structure,
        drawCount: count,
        packet,
        // The shared geometry interpreter proved the same committed topology
        // and draw count too. Preserve its immutable plan for subsequent full
        // transactions, just as plannedScene does; it owns no viewport bounds.
        layoutPlan: features
            ? null
            : retained
              ? retained.layoutPlan
              : layoutPlan,
        hasTextLayout: !!(features & advancedTextLayout),
        hasSelection: !!(
            features &
            (selectionControlsLayout | styledControlsLayout)
        ),
        writer,
        committedProps,
    };
}
// Cover a logical rectangle with integer device pixels, including negative origins.
export function deviceBounds(bounds, scale) {
    if (
        typeof scale !== "number" ||
        !Number.isFinite(scale) ||
        scale <= 0 ||
        scale > 16
    )
        throw new RangeError("Invalid GUI scale");
    const x = Math.floor(bounds.x * scale),
        y = Math.floor(bounds.y * scale);
    return {
        x,
        y,
        width:
            bounds.width > 0
                ? Math.ceil((bounds.x + bounds.width) * scale) - x
                : 0,
        height:
            bounds.height > 0
                ? Math.ceil((bounds.y + bounds.height) * scale) - y
                : 0,
    };
}

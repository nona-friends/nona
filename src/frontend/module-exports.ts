import type { Binding, StorageBinding, BoundModule } from "./bound.js";
import type { ModuleRecord } from "./modules.js";
import { boundNames } from "./declarations.js";

/** Resolve current-graph exports after cached local bindings are reconstructed.
 * Keep cycle/ambiguity traversal independent of the binder's scope analysis.
 */
export function moduleExportResolver(
    moduleRecords: ModuleRecord[],
    moduleNames: Map<string, Binding>[],
    modules: BoundModule[],
    placeholders: {
        binding: StorageBinding;
        from: number;
        imported: string | null;
    }[],
) {
    type Resolution = { binding: StorageBinding } | null | "ambiguous";
    const localExports = (index: number): Map<string, string> => {
        const result = new Map<string, string>();
        for (const statement of moduleRecords[index]!.ast.body)
            if (statement.kind === "Export" && statement.source === undefined) {
                if (statement.defaultExpression)
                    result.set("default", "*default*");
                else if (statement.declaration) {
                    const declaration = statement.declaration;
                    const ids =
                        declaration.kind === "Var"
                            ? declaration.declarations.flatMap((d) =>
                                  boundNames(d.id),
                              )
                            : [declaration.id];
                    const isDefault = statement.isDefault === true;
                    for (const id of ids)
                        result.set(isDefault ? "default" : id.name, id.name);
                } else
                    for (const specifier of statement.specifiers ?? [])
                        result.set(specifier.exported, specifier.local);
            }
        return result;
    };
    const indirectExports = (
        index: number,
    ): { exported: string; from: number; imported: string | null }[] =>
        moduleRecords[index]!.ast.body.flatMap(
            (
                statement,
            ): {
                exported: string;
                from: number;
                imported: string | null;
            }[] => {
                if (
                    statement.kind !== "Export" ||
                    statement.source === undefined
                )
                    return [];
                const from = moduleRecords[index]!.requests.get(
                    statement.source,
                )!;
                if (statement.star)
                    return statement.namespace === undefined
                        ? []
                        : [
                              {
                                  exported: statement.namespace,
                                  from,
                                  imported: null,
                              },
                          ];
                return (statement.specifiers ?? []).map((specifier) => ({
                    exported: specifier.exported,
                    from,
                    imported: specifier.local,
                }));
            },
        );
    const starExports = (index: number): number[] =>
        moduleRecords[index]!.ast.body.flatMap((statement) =>
            statement.kind === "Export" &&
            statement.star &&
            statement.namespace === undefined
                ? [moduleRecords[index]!.requests.get(statement.source!)!]
                : [],
        );
    const resolveExport = (
        index: number,
        name: string,
        resolveSet: Set<string>,
    ): Resolution => {
        const key = index + "\u0000" + name;
        if (resolveSet.has(key)) return null;
        resolveSet.add(key);
        const local = localExports(index).get(name);
        if (local !== undefined) {
            const binding = moduleNames[index]!.get(local) as
                StorageBinding | undefined;
            if (!binding) return null;
            const placeholder = placeholders.find((p) => p.binding === binding);
            if (placeholder) {
                if (placeholder.imported === null)
                    return { binding: modules[placeholder.from]!.namespace };
                return resolveExport(
                    placeholder.from,
                    placeholder.imported,
                    resolveSet,
                );
            }
            return { binding };
        }
        for (const entry of indirectExports(index))
            if (entry.exported === name) {
                if (entry.imported === null)
                    return { binding: modules[entry.from]!.namespace };
                return resolveExport(entry.from, entry.imported, resolveSet);
            }
        if (name === "default") return null;
        let star: Resolution = null;
        for (const from of starExports(index)) {
            const resolution = resolveExport(from, name, resolveSet);
            if (resolution === "ambiguous") return "ambiguous";
            if (resolution === null) continue;
            if (star === null) star = resolution;
            else if (star.binding !== resolution.binding) return "ambiguous";
        }
        return star;
    };
    const exportedNames = (index: number, visited: Set<number>): string[] => {
        if (visited.has(index)) return [];
        visited.add(index);
        const names = [
            ...localExports(index).keys(),
            ...indirectExports(index).map((entry) => entry.exported),
        ];
        for (const from of starExports(index))
            for (const name of exportedNames(from, visited))
                if (name !== "default" && !names.includes(name))
                    names.push(name);
        return names;
    };

    return { indirectExports, resolveExport, exportedNames };
}

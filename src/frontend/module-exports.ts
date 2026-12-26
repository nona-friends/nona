import { boundNames } from "./declarations.js";
import type { ModuleRecord } from "./modules.js";

/** Read a module's export declarations without following re-export chains. */
export function exportDeclarations(moduleRecords: readonly ModuleRecord[]) {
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
    return { localExports, indirectExports, starExports };
}

import type { Program, FunctionNode, Node } from "./ast.js";
import type { ModuleRecord } from "./modules.js";
import type { DependencyManifest } from "../incremental-cache.js";
/** Unlinked, module-owned analysis. Indices are local to these arrays only. */
export interface LocalModuleBinding extends BoundProgram {
    names: Map<string, Binding>;
    imports: {
        binding: StorageBinding;
        source: string;
        imported: string | null;
        node: Node;
    }[];
    /** Symbolic references to the classic script environment, rebound by name. */
    externals: Map<string, Binding>;
    computed: import("./ast.js").Member[];
}
export interface ModuleBindingMetadata {
    localIdentity: string;
    /** Includes the reachable closure once each; cycles never use recursive hashes. */
    dependencies: DependencyManifest;
    identity: string;
}
/** A module environment: its namespace/import.meta storage and namespace getters. */
export interface BoundModule {
    record: ModuleRecord;
    namespace: StorageBinding;
    meta: StorageBinding;
    exportNames: string[];
    getters: BoundFunction[];
    binding?: ModuleBindingMetadata;
    /** Link failure of a module only reachable through import(); rejects that import at run time. */ linkError?: string;
}
export type StorageBinding = {
    kind: "global" | "local" | "parameter";
    index: number;
    name: string;
    owner: number;
    captured?: boolean;
    /** Written after its initialization (assignment, update, redeclaration, arguments aliasing). */ assigned?: boolean;
    lexical?: boolean;
    mutable?: boolean;
    silentImmutable?: boolean;
    module?: boolean;
    /** An import binding of nona:ffi define(), compiled statically. */ ffiDefine?: boolean;
    /**
     * A local that holds this function for its whole life: its only write is
     * the initialization by one plain (not generator, not async) function
     * declaration, and no with object environment or eval var environment can
     * answer for its name (#239). Reads of its cell are annotated with the
     * declaration's code label (readCell.function).
     */
    knownFunction?: BoundFunction;
};
export type Binding = StorageBinding | { kind: "globalProperty"; name: string };
export interface BoundFunction {
    module?: number;
    strict: boolean;
    declaration: FunctionNode;
    index: number;
    parent: BoundFunction | null;
    parameters: StorageBinding[];
    restParameter?: StorageBinding;
    locals: StorageBinding[];
    captures: StorageBinding[];
    declarations: BoundFunction[];
    self?: StorageBinding;
    argumentsBinding?: StorageBinding;
    /** Inside code from Function() or a CommonJS wrapper: its strictness is its own, not the module's. */
    dynamicScope?: boolean;
    /** Compiled per realm (js.rfn.N), with its nested functions. */ realmLocal?: boolean;
}
export interface BoundProgram {
    ast: Program;
    globals: StorageBinding[];
    mainLocals: StorageBinding[];
    functions: BoundFunction[];
    declarations: BoundFunction[];
    functionNodes: Map<FunctionNode, BoundFunction>;
    bindings: Map<Node, Binding>;
    withChains: Map<Node, StorageBinding[]>;
    modules?: BoundModule[];
    lexicalScopes: Map<Node, StorageBinding[]>;
    scopeFunctions: Map<Node, BoundFunction[]>;
    /** Annex B.3.3: block function declaration -> its var binding */ annexBFunctions?: Map<
        Node,
        Binding
    >;
}

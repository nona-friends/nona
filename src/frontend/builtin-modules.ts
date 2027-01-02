import type { ModuleHost } from "./modules.js";
import { ffiModuleSource } from "../ffi.js";
import { win32SettingsModuleSource } from "./win32-settings-module.js";
import {
    guiModuleSource,
    guiElementsSource,
    guiLayoutSource,
    guiSceneSource,
    guiVirtualSource,
} from "./gui-module.js";
import { fsModuleSource, fsPromisesModuleSource } from "./fs-module.js";
import { constantsModuleSource } from "./constants-module.js";
import { CompileError } from "../diagnostics.js";
import { getTarget, type Target } from "../target.js";
import { eventsModuleForTarget } from "./events-module.js";
import { asyncHooksModuleSource } from "./async-hooks-module.js";
import { bufferModuleSource } from "./buffer-module.js";
import {
    streamModuleSource,
    streamPromisesModuleSource,
    streamConsumersModuleSource,
    streamWebModuleSource,
} from "./stream-module.js";
import { stringDecoderModuleSource } from "./string-decoder-module.js";
import { nativeModuleSource } from "./native-module.js";
import { jsonModuleSource } from "./json-module.js";
import { netModuleSource } from "./net-module.js";
import { dnsModuleSource } from "./dns-module.js";
import { childProcessModuleSource } from "./child-process-module.js";
import { httpModuleSource } from "./http-module.js";
import { pathCoreSourceForTarget, pathModuleSource } from "./path-module.js";
import { networkStreamModuleSource } from "./network-stream-module.js";
import { commonJsModuleSource } from "./commonjs-module.js";
import { entropySource } from "../selfhost-adapters.js";
import { httpsModuleSource } from "./https-module.js";
import { tlsCryptoModuleSource } from "./tls-crypto-module.js";
import { tlsModuleSource } from "./tls-module.js";
import {
    modulesDiagnosticsChannel,
    modulesFetch,
} from "../lib/sources.generated.js";
import { x509ModuleSource, x509StoreModuleSource } from "./x509-module.js";
import {
    modulesCryptoAes,
    modulesCryptoField,
    modulesCryptoJwk,
    modulesCryptoKeyBytes,
    modulesCryptoKeyCurves,
    modulesCryptoKeyDer,
    modulesCryptoKeyMaterial,
    modulesCryptoKeyPbe,
    modulesCryptoKeyPem,
    modulesCryptoKeyRsa,
    modulesDer,
    modulesKeyObject,
    modulesX509Core,
} from "../lib/sources.generated.js";
import {
    nodeCompatModules,
    cryptoModuleSource,
} from "./node-compat-modules.js";

/** Curated Win32 declarations on top of `nona:ffi`. */
const win32ModuleSource = `import {define, lastError} from 'nona:ffi';
export {lastError};
export const HKEY_CLASSES_ROOT = -2147483648;
export const HKEY_CURRENT_USER = -2147483647;
export const HKEY_LOCAL_MACHINE = -2147483646;
export const KEY_READ = 0x20019;
export const KEY_WRITE = 0x20006;
export const KEY_ALL_ACCESS = 0xF003F;
export const REG_SZ = 1;
export const REG_DWORD = 4;
export const ERROR_SUCCESS = 0;
export const ERROR_FILE_NOT_FOUND = 2;
export const ERROR_ALREADY_EXISTS = 183;
export const SPI_GETDESKWALLPAPER = 0x0073;
export const SPI_SETDESKWALLPAPER = 0x0014;
export const SPIF_UPDATEINIFILE = 0x01;
export const SPIF_SENDCHANGE = 0x02;
export const MB_OK = 0;
export const MB_ICONERROR = 0x10;
export const MB_ICONINFORMATION = 0x40;
export const MAX_PATH = 260;
// user32
export const MessageBoxW = define('user32.dll', 'MessageBoxW', 'i32(ptr,wstr,wstr,u32)');
export const GetSystemMetrics = define('user32.dll', 'GetSystemMetrics', 'i32(i32)');
/** SystemParametersInfoW with a string pvParam (for example SPI_SETDESKWALLPAPER). */
export const SystemParametersInfoW = define('user32.dll', 'SystemParametersInfoW', 'bool(u32,u32,wstr,u32)');
/** SystemParametersInfoW with a buffer pvParam (for example SPI_GETDESKWALLPAPER into a Uint16Array). */
export const SystemParametersInfoBufferW = define('user32.dll', 'SystemParametersInfoW', 'bool(u32,u32,buf,u32)');
// kernel32
export const CreateMutexW = define('kernel32.dll', 'CreateMutexW', 'ptr(ptr,bool,wstr)');
export const ReleaseMutex = define('kernel32.dll', 'ReleaseMutex', 'bool(ptr)');
export const CloseHandle = define('kernel32.dll', 'CloseHandle', 'bool(ptr)');
export const GetModuleFileNameW = define('kernel32.dll', 'GetModuleFileNameW', 'u32(ptr,buf,u32)');
export const GetCurrentProcessId = define('kernel32.dll', 'GetCurrentProcessId', 'u32()');
// advapi32
export const RegCreateKeyExW = define('advapi32.dll', 'RegCreateKeyExW', 'i32(ptr,wstr,u32,ptr,u32,u32,ptr,buf,buf)');
export const RegOpenKeyExW = define('advapi32.dll', 'RegOpenKeyExW', 'i32(ptr,wstr,u32,u32,buf)');
export const RegSetValueExW = define('advapi32.dll', 'RegSetValueExW', 'i32(ptr,wstr,u32,u32,buf,u32)');
export const RegQueryValueExW = define('advapi32.dll', 'RegQueryValueExW', 'i32(ptr,wstr,ptr,buf,buf,buf)');
export const RegDeleteValueW = define('advapi32.dll', 'RegDeleteValueW', 'i32(ptr,wstr)');
export const RegDeleteKeyW = define('advapi32.dll', 'RegDeleteKeyW', 'i32(ptr,wstr)');
export const RegCloseKey = define('advapi32.dll', 'RegCloseKey', 'i32(ptr)');

/** A UTF-16 string as a NUL-terminated Uint16Array (for buf parameters). */
export function wideString(text) {
  text = String(text);
  const buffer = new Uint16Array(text.length + 1);
  for (let i = 0; i < text.length; i++) buffer[i] = text.charCodeAt(i);
  return buffer;
}
/** Decode a NUL-terminated UTF-16 buffer. */
export function fromWideString(buffer) {
  let text = '';
  for (let i = 0; i < buffer.length && buffer[i] !== 0; i++) text += String.fromCharCode(buffer[i]);
  return text;
}
/** Read a HKEY (or other handle) written by the callee into an 8-byte buffer. */
export function readHandle(buffer) {
  const view = new DataView(buffer.buffer || buffer, buffer.byteOffset || 0, 8);
  return view.getUint32(0, true) + view.getInt32(4, true) * 4294967296;
}
`;

/** node:process / nona:process share the runtime's original lazy process. */
const processModuleSource = `const process = import.meta.host.process();
export default process;
export const argv = process.argv, env = process.env, platform = process.platform, arch = process.arch, pid = process.pid, execPath = process.execPath;
export function exit(code) { return process.exit(code); }
export function cwd() { return process.cwd(); }
export const argv0 = process.argv0, execArgv = process.execArgv, ppid = process.ppid, chdir = process.chdir, hrtime = process.hrtime, uptime = process.uptime, nextTick = process.nextTick;
export const stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, openStdin = process.openStdin, emitWarning = process.emitWarning, kill = process.kill, cpuUsage = process.cpuUsage, resourceUsage = process.resourceUsage;
export const on = process.on, once = process.once, off = process.off, emit = process.emit, addListener = process.addListener, removeListener = process.removeListener, removeAllListeners = process.removeAllListeners, listeners = process.listeners, listenerCount = process.listenerCount, eventNames = process.eventNames, getMaxListeners = process.getMaxListeners, setMaxListeners = process.setMaxListeners;
export const getuid = process.getuid, geteuid = process.geteuid, getgid = process.getgid, getegid = process.getegid, umask = process.umask;
  export const getgroups = process.getgroups, setgroups = process.setgroups, setuid = process.setuid, seteuid = process.seteuid, setgid = process.setgid, setegid = process.setegid, initgroups = process.initgroups;
export const getActiveResourcesInfo = process.getActiveResourcesInfo, ref = process.ref, unref = process.unref, loadEnvFile = process.loadEnvFile, availableMemory = process.availableMemory, constrainedMemory = process.constrainedMemory, memoryUsage = process.memoryUsage, threadCpuUsage = process.threadCpuUsage, execve = process.execve;
export const setUncaughtExceptionCaptureCallback = process.setUncaughtExceptionCaptureCallback, hasUncaughtExceptionCaptureCallback = process.hasUncaughtExceptionCaptureCallback;
export const addUncaughtExceptionCaptureCallback = process.addUncaughtExceptionCaptureCallback;
export const finalization = process.finalization;
export const getBuiltinModule = process.getBuiltinModule;
export const abort = process.abort;
export const report = process.report;
export const version = process.version, versions = process.versions, release = process.release, features = process.features, config = process.config;
`;

/** A `nona:` alias re-exports the `node:` module, so both share one instance (one Buffer, one EventEmitter class). */
function aliasOf(specifier: string): string {
    return `export * from '${specifier}';\nexport {default} from '${specifier}';\n`;
}
const sources = new Map<string, (target: Target) => string>([
    ["node:buffer", () => bufferModuleSource],
    ["buffer", () => bufferModuleSource],
    ["nona:buffer", () => bufferModuleSource],
    ["nona:ffi", () => ffiModuleSource],
    ["nona:win32", () => win32ModuleSource],
    ["nona:win32/settings", win32SettingsModuleSource],
    ["nona:gui", guiModuleSource],
    ["nona:internal/gui-elements", () => guiElementsSource],
    ["nona:internal/gui-virtual", () => guiVirtualSource],
    ["nona:internal/gui-layout", () => guiLayoutSource],
    ["nona:internal/gui-scene", () => guiSceneSource],
    ["nona:fs", fsModuleSource],
    ["node:fs", fsModuleSource],
    ["node:constants", constantsModuleSource],
    ...["node:fs/promises", "nona:fs/promises"].map(
        (name) =>
            [name, () => fsPromisesModuleSource] as [string, () => string],
    ),
    ["node:events", eventsModuleForTarget],
    ["node:diagnostics_channel", () => modulesDiagnosticsChannel],
    ["node:async_hooks", () => asyncHooksModuleSource],
    ["nona:async_hooks", () => asyncHooksModuleSource],
    ["events", eventsModuleForTarget],
    ["nona:events", eventsModuleForTarget],
    ["node:path", () => pathModuleSource],
    ["nona:internal/path-core", pathCoreSourceForTarget],
    [
        "nona:internal/entropy",
        (target) => entropySource(target) + "export { randomBytes };",
    ],
    ...["posix", "win32"].map(
        (flavor) =>
            [
                "node:path/" + flavor,
                () =>
                    `import {${flavor} as path} from 'node:path'; export default path; export const {resolve,normalize,isAbsolute,join,relative,toNamespacedPath,dirname,basename,extname,format,parse,matchesGlob,sep,delimiter,posix,win32,_makeLong}=path;`,
            ] as [string, () => string],
    ),
    ["nona:process", () => processModuleSource],
    ...["node:stream", "nona:stream"].map(
        (name) => [name, () => streamModuleSource] as [string, () => string],
    ),
    ...["node:stream/promises", "nona:stream/promises"].map(
        (name) =>
            [name, () => streamPromisesModuleSource] as [string, () => string],
    ),
    ...["node:stream/consumers", "nona:stream/consumers"].map(
        (name) =>
            [name, () => streamConsumersModuleSource] as [string, () => string],
    ),
    ...["node:stream/web", "nona:stream/web"].map(
        (name) => [name, () => streamWebModuleSource] as [string, () => string],
    ),
    ["node:process", () => processModuleSource],
    ["node:string_decoder", () => stringDecoderModuleSource],
    ["nona:string_decoder", () => aliasOf("node:string_decoder")],
    ["nona:internal/stream", () => networkStreamModuleSource],
    ["nona:internal/native", () => nativeModuleSource],
    ["nona:json", () => jsonModuleSource],
    ["nona:internal/commonjs", () => commonJsModuleSource],
    ["nona:internal/fetch", () => modulesFetch],
    ["nona:internal/tls-crypto", () => tlsCryptoModuleSource],
    ["nona:internal/crypto-aes", () => modulesCryptoAes],
    ["nona:internal/crypto-field", () => modulesCryptoField],
    ["nona:internal/crypto-key-bytes", () => modulesCryptoKeyBytes],
    ["nona:internal/crypto-key-curves", () => modulesCryptoKeyCurves],
    ["nona:internal/crypto-key-der", () => modulesCryptoKeyDer],
    ["nona:internal/crypto-key-material", () => modulesCryptoKeyMaterial],
    ["nona:internal/crypto-key-pbe", () => modulesCryptoKeyPbe],
    ["nona:internal/crypto-key-pem", () => modulesCryptoKeyPem],
    ["nona:internal/crypto-key-rsa", () => modulesCryptoKeyRsa],
    ["nona:internal/crypto-jwk", () => modulesCryptoJwk],
    ["nona:internal/key-object", () => modulesKeyObject],
    ["nona:internal/der", () => modulesDer],
    ["nona:internal/x509-core", () => modulesX509Core],
    ["nona:internal/x509", () => x509ModuleSource],
    ["nona:internal/x509-store", x509StoreModuleSource],
    ["node:crypto", cryptoModuleSource],
    ...nodeCompatModules.map(
        ([name, source]) => [name, () => source] as [string, () => string],
    ),
    ["nona:zlib", () => aliasOf("node:zlib")],
    ["node:net", netModuleSource],
    ["node:dns", dnsModuleSource],
    ["nona:net", () => aliasOf("node:net")],
    ["node:child_process", childProcessModuleSource],
    ["nona:child_process", () => aliasOf("node:child_process")],
    ["node:http", () => httpModuleSource],
    ["nona:http", () => aliasOf("node:http")],
    ["node:tls", () => tlsModuleSource],
    ["nona:tls", () => aliasOf("node:tls")],
    ["node:https", () => httpsModuleSource],
    ["nona:https", () => aliasOf("node:https")],
]);

export function isBuiltinModule(specifier: string): boolean {
    return sources.has(specifier) || sources.has("node:" + specifier);
}

/** The builtin specifiers a program for this target can import or require (`fs`, `node:fs`, `nona:fs`, ...). */
export function builtinSpecifiers(target: Target): Set<string> {
    return new Set(
        builtinInventory(target).flatMap((record) => record.aliases),
    );
}

/** Resolve provider aliases against the actual implementation for this target. */
function builtinInventory(
    target: Target,
    unavailable?: Map<string, string>,
): { path: string; source: string; aliases: string[] }[] {
    const implemented = new Map<string, string>();
    for (const [specifier, provider] of sources) {
        if (specifier === "nona:win32" && getTarget(target)!.os !== "win32")
            continue;
        if (specifier.startsWith("nona:internal/")) continue;
        if (
            [
                "node:net",
                "node:dns",
                "nona:net",
                "node:http",
                "nona:http",
                "node:tls",
                "nona:tls",
                "node:https",
                "nona:https",
            ].includes(specifier) &&
            target !== "win32-x64" &&
            target !== "linux-x64"
        )
            continue;
        let source: string;
        try {
            source = provider(target);
        } catch (error) {
            if (
                error instanceof CompileError &&
                error.diagnostics.every((d) => d.code === "E_HOST_MODULE")
            ) {
                unavailable?.set(specifier, error.message);
                continue;
            }
            throw error;
        }
        implemented.set(specifier, source);
    }
    const records = new Map<
        string,
        { path: string; source: string; aliases: string[] }
    >();
    for (const [specifier, source] of implemented) {
        const nodeAlias =
            "node:" +
            (specifier.startsWith("nona:") ? specifier.slice(5) : specifier);
        const path =
            !specifier.startsWith("node:") &&
            implemented.get(nodeAlias) === source
                ? nodeAlias
                : specifier;
        let record = records.get(path);
        if (!record) {
            record = { path, source, aliases: [] };
            records.set(path, record);
        }
        for (const alias of [
            specifier,
            ...(specifier.startsWith("node:") ? [specifier.slice(5)] : []),
        ])
            if (!record.aliases.includes(alias)) record.aliases.push(alias);
    }
    return [...records.values()];
}

/** Wrap a module host so that `nona:*` (and supported `node:*`) specifiers resolve to built-in modules. */
export function withBuiltinModules(
    host: ModuleHost,
    target: Target,
): ModuleHost {
    const unavailable = new Map<string, string>();
    const inventory = builtinInventory(target, unavailable),
        aliases = new Map(
            inventory.flatMap((record) =>
                record.aliases.map((alias) => [alias, record] as const),
            ),
        );
    // Apply the same module visibility rule to both resolution hooks.
    const hiddenKeyObject = (specifier: string, referrer: string) =>
        specifier === "nona:internal/key-object" && !sources.has(referrer);
    return {
        formatResolutionError: host.formatResolutionError
            ? (diagnostic) => host.formatResolutionError!(diagnostic)
            : undefined,
        request: host.request
            ? (specifier, referrer, kind, span) => {
                  if (specifier === null)
                      return host.request!(null, referrer, kind, span);
                  if (hiddenKeyObject(specifier, referrer)) return {};
                  const path = aliases.get(specifier)?.path;
                  const builtin = path
                      ? { path }
                      : !sources.has(specifier)
                        ? undefined
                        : specifier.startsWith("nona:internal/")
                          ? { path: specifier }
                          : {
                                failure: "unavailable-builtin" as const,
                                reason:
                                    unavailable.get(specifier) ??
                                    `Unsupported builtin '${specifier}' for ${target}`,
                            };
                  return host.request!(
                      specifier,
                      referrer,
                      kind,
                      span,
                      builtin,
                  );
              }
            : undefined,
        resolve: (specifier, referrer) => {
            if (hiddenKeyObject(specifier, referrer)) return undefined;
            return (
                aliases.get(specifier)?.path ??
                (sources.has(specifier)
                    ? specifier
                    : host.resolve(specifier, referrer))
            );
        },
        read: (path) =>
            aliases.get(path)?.source ??
            sources.get(path)?.(target) ??
            host.read(path),
        // Internal modules are built-ins without registry names: like the
        // public ones, their trusted sources skip the getBuiltinModule scan.
        builtinAliases: (path) =>
            aliases.get(path)?.aliases ??
            (path.startsWith("nona:internal/") && sources.has(path)
                ? []
                : undefined),
        builtinCandidates: (includeOptIn = false) =>
            inventory
                .filter((record) => includeOptIn || record.path !== "nona:gui")
                .map((record) => record.path),
        builtinGlobalCandidates: () =>
            target === "win32-x64" || target === "linux-x64"
                ? ["nona:internal/fetch"]
                : [],
        ...(host.candidates
            ? { candidates: (referrer: string) => host.candidates!(referrer) }
            : {}),
        ...(host.program
            ? { program: (path: string) => host.program!(path) }
            : {}),
    };
}

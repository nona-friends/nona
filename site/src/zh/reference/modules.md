# 内置模块与全局对象

[完整性审计](/reference/completeness-audit)（英文）记录 API 限制、有限的 Windows x64 样例及在 Windows 编译后于 WSL2 运行的 Linux x64 样例、比较、风险和按优先级排序的路线图。[独立审查记录](https://github.com/40oleg/nona/blob/main/docs/completeness-review.md#step-6-final-independent-review)包含最终结论、复现检查及剩余限制。

Nona 程序在没有 Node.js 的情况下运行。下面的宿主 API 是编译器的一部分：原生运行时和小型 JavaScript 前导代码会编译进每个可执行文件，内置模块则在程序导入时编译进去。

`constants` 和 `node:constants` 共享同一实例，在全部八个目标上提供目标平台的文件系统常量，支持默认导出和具名导出。不包含信号、errno 或加密常量；参见[英文参考](/reference/fs#filesystem-constants)。

Windows x64 和 Linux x64 上的脚本、CommonJS 和 ES 模块无需导入网络模块即可使用全局 `fetch`。支持 JSON、二进制请求体、重定向、取消以及使用 16 KiB 字节队列的增量读取。每个响应体（包括 401）都必须读取或取消；重新认证由应用程序控制。参见 [Fetch 子集和响应所有权保证](/reference/network#global-fetch)（英文）。

Windows x64 和 Linux x64 无需导入模块即可使用全局 `WebSocket` 客户端。编译器按需链接它。客户端支持 `ws:`、`wss:`、子协议协商以及文本和二进制消息。`wss:` 会验证证书和主机名。参见 [WebSocket API、限制和测试](/reference/network#global-websocket)（英文）。

`dns` 和 `node:dns` 在 Linux/Windows x64 上提供回调式 `lookup`。参见 [DNS 限制与 PostgreSQL 验证结果](/reference/network#node-dns)。

## 概览

| API                                                                                                                                                                                                                                                                                        | 类型           | 目标平台                             | 参考                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- | ------------------------------------ | -------------------------------------------------------------------------- |
| `setTimeout`、`setInterval`、`clearTimeout`、`clearInterval`、`setImmediate`/`clearImmediate`、`queueMicrotask`、`performance.now()`                                                                                                                                                       | 全局           | 全部八个原生目标                     | [定时器与事件循环](/zh/reference/host-apis)                                |
| `process`                                                                                                                                                                                                                                                                                  | 全局           | 全部八个原生目标                     | [process](/zh/reference/process)                                           |
| `TextEncoder`、`TextDecoder`                                                                                                                                                                                                                                                               | 全局           | 全部八个                             | [文件系统与文本编码](/zh/reference/fs#textencoder-and-textdecoder)         |
| `console.log`                                                                                                                                                                                                                                                                              | 全局           | 全部八个                             | 以 UTF-8 写入标准输出                                                      |
| `console.error`、`console.warn`                                                                                                                                                                                                                                                            | 全局           | 全部八个                             | 以 UTF-8 写入标准错误（`console.info`、`console.debug`：标准输出）         |
| `nona:process`、`node:process`                                                                                                                                                                                                                                                             | 模块           | 全部八个原生目标                     | [process](/zh/reference/process)                                           |
| `node:stream`、`stream`、`nona:stream`、`node:stream/promises`、`node:stream/consumers`, `node:stream/web`                                                                                                                                                                                 | 模块           | 全部八个原生目标                     | [流与标准 I/O](/zh/reference/process)                                      |
| `node:zlib`, `zlib`, `nona:zlib`                                                                                                                                                                                                                                                           | 模块           | 全部八个原生目标                     | [zlib](/reference/host-apis#zlib)                                          |
| `nona:json`                                                                                                                                                                                                                                                                                | 模块           | 全部八个原生目标                     | [JSON to bytes](/reference/host-apis#json-to-utf-8-bytes)                  |
| `nona:fs`、`node:fs`、`node:fs/promises`                                                                                                                                                                                                                                                   | 模块           | 全部八个                             | [文件系统与文本编码](/zh/reference/fs)                                     |
| `node:async_hooks`、`nona:async_hooks`                                                                                                                                                                                                                                                     | 模块           | 全部八个                             | 手动异步资源、钩子和本地上下文存储；不提供原生资源钩子和 GC 销毁。         |
| `node:events`、`events`、`nona:events`                                                                                                                                                                                                                                                     | 模块           | 全部八个                             | [EventEmitter 与异步事件辅助函数](/reference/host-apis#events)             |
| `node:path`、`path`、`node:path/posix`、`node:path/win32`                                                                                                                                                                                                                                  | 模块           | 全部八个                             | [路径](/zh/reference/host-apis#paths-node-path)                            |
| `nona:http`、`node:http`、`node:https`、`nona:net`、`node:net`、`node:string_decoder`                                                                                                                                                                                                      | 模块           | Windows、Linux                       | [网络（英文）](/reference/network)                                         |
| `node:child_process`, `child_process`, `nona:child_process`                                                                                                                                                                                                                                | 模块           | 全部八个原生目标                     | [子进程](/reference/host-apis#child-processes)                             |
| `URL`、`URLSearchParams`、`node:url`、`url`                                                                                                                                                                                                                                                | 全局对象和模块 | 全部八个                             | [URL](/zh/reference/host-apis#url)                                         |
| `node:os`、`node:tty`、`node:util`、`node:util/types`、`node:assert`、`node:assert/strict`、`node:crypto`、`node:querystring`、`node:timers`、`node:timers/promises`、`node:perf_hooks`、`node:module`、`node:worker_threads`、`node:tls`、`node:http2`、`node:zlib`（及其不带前缀的名称） | 模块           | 全部八个                             | [Node.js 支持模块](/zh/reference/host-apis#nodejs-support-modules)         |
| `node:buffer`、`buffer`、`nona:buffer`、`Buffer`、`Blob`、`File`                                                                                                                                                                                                                           | 全局对象和模块 | 全部八个                             | [Buffer 与二进制数据（英文）](/reference/host-apis#buffer-and-binary-data) |
| `nona:ffi`                                                                                                                                                                                                                                                                                 | 模块           | Windows（DLL）、全部八个（系统调用） | [原生函数（FFI）](/zh/reference/ffi)                                       |
| `nona:win32`                                                                                                                                                                                                                                                                               | 模块           | Windows                              | 见下文及 [FFI](/zh/reference/ffi#nona-win32)                               |

## 规则

- 全局对象在脚本和模块中都可用。
- 内置模块可以在模块代码（`.mjs` 或 `--module`）中导入，可以在 CommonJS 模块中通过 `require` 加载（`require('fs')`、`require('node:fs')`），也可以在脚本中用字面量 `import()` 加载。FFI 声明（`define`）必须位于模块代码中。
- 支持的 Node 模块：`node:fs`、`node:fs/promises`、`node:process`、`node:path`（别名 `path`）、`node:events`（别名 `events`/`nona:events`）、`node:async_hooks`（别名 `nona:async_hooks`），以及 `node:stream`、`node:stream/promises`、`node:stream/consumers`, `node:stream/web`、`node:zlib`、`node:buffer`（别名 `buffer`/`nona:buffer`）。全局 `Buffer`、`Blob`、`File`、`URL`、`URLSearchParams` 和 `crypto` 可用。`node:http`、`node:net` 和 `node:string_decoder` 用于网络，`node:os`、`node:tty`、`node:util`、`node:url`、`node:assert`、`node:crypto`、`node:querystring`、`node:timers`、`node:perf_hooks`、`node:module`、`node:worker_threads` 和 `node:https`、`node:tls`、`node:http2`、`node:zlib` 用于 [npm 包](/reference/npm)。
- `nona:win32` 和 DLL 声明只能为 `win32-x64` 编译；系统调用声明只能为 `linux-x64` 编译。

## `nona:win32` {#nona-win32}

基于 [`nona:ffi`](/zh/reference/ffi) 的现成声明。每个函数都是一个原生转换桩：参数按照[签名类型](/zh/reference/ffi#signatures)中的说明进行转换。

### user32

| 导出                          | 签名                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `MessageBoxW`                 | `i32(ptr hwnd, wstr text, wstr caption, u32 type)`                                                |
| `GetSystemMetrics`            | `i32(i32 index)`                                                                                  |
| `SystemParametersInfoW`       | `bool(u32 action, u32 param, wstr value, u32 flags)`——用于字符串参数，例如 `SPI_SETDESKWALLPAPER` |
| `SystemParametersInfoBufferW` | `bool(u32 action, u32 param, buf value, u32 flags)`——用于缓冲区参数，例如 `SPI_GETDESKWALLPAPER`  |

### kernel32

| 导出                  | 签名                                                |
| --------------------- | --------------------------------------------------- |
| `CreateMutexW`        | `ptr(ptr attributes, bool initialOwner, wstr name)` |
| `ReleaseMutex`        | `bool(ptr mutex)`                                   |
| `CloseHandle`         | `bool(ptr handle)`                                  |
| `GetModuleFileNameW`  | `u32(ptr module, buf path, u32 size)`               |
| `GetCurrentProcessId` | `u32()`                                             |

### advapi32

| 导出               | 签名                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `RegCreateKeyExW`  | `i32(ptr key, wstr subKey, u32 reserved, ptr class, u32 options, u32 access, ptr security, buf result, buf disposition)` |
| `RegOpenKeyExW`    | `i32(ptr key, wstr subKey, u32 options, u32 access, buf result)`                                                         |
| `RegSetValueExW`   | `i32(ptr key, wstr name, u32 reserved, u32 type, buf data, u32 size)`                                                    |
| `RegQueryValueExW` | `i32(ptr key, wstr name, ptr reserved, buf type, buf data, buf size)`                                                    |
| `RegDeleteValueW`  | `i32(ptr key, wstr name)`                                                                                                |
| `RegDeleteKeyW`    | `i32(ptr key, wstr subKey)`                                                                                              |
| `RegCloseKey`      | `i32(ptr key)`                                                                                                           |

### 常量

| 导出                                                            | 值                                   |
| --------------------------------------------------------------- | ------------------------------------ |
| `HKEY_CLASSES_ROOT`、`HKEY_CURRENT_USER`、`HKEY_LOCAL_MACHINE`  | 预定义的注册表键（符号扩展后的句柄） |
| `KEY_READ`、`KEY_WRITE`、`KEY_ALL_ACCESS`                       | `0x20019`、`0x20006`、`0xF003F`      |
| `REG_SZ`、`REG_DWORD`                                           | `1`、`4`                             |
| `ERROR_SUCCESS`、`ERROR_FILE_NOT_FOUND`、`ERROR_ALREADY_EXISTS` | `0`、`2`、`183`                      |
| `SPI_GETDESKWALLPAPER`、`SPI_SETDESKWALLPAPER`                  | `0x73`、`0x14`                       |
| `SPIF_UPDATEINIFILE`、`SPIF_SENDCHANGE`                         | `1`、`2`                             |
| `MB_OK`、`MB_ICONERROR`、`MB_ICONINFORMATION`                   | `0`、`0x10`、`0x40`                  |
| `MAX_PATH`                                                      | `260`                                |

### 辅助函数

| 导出                     | 说明                                                                         |
| ------------------------ | ---------------------------------------------------------------------------- |
| `lastError()`            | 在最近一次 FFI 调用后立即捕获的 `GetLastError()`（从 `nona:ffi` 重新导出）。 |
| `wideString(text)`       | 以 NUL 结尾的 `Uint16Array`，用于期望 UTF-16 字符串的 `buf` 参数。           |
| `fromWideString(buffer)` | 解码以 NUL 结尾的 UTF-16 缓冲区。                                            |
| `readHandle(buffer)`     | 读取函数写入 8 字节缓冲区的句柄（例如 `HKEY`）。                             |

未列出的函数，请用 [`nona:ffi`](/zh/reference/ffi) 中的 `define` 自行声明。

## `node:buffer`, `buffer`, `nona:buffer`

这些别名导出全局 `Buffer`、`Blob` 和 `File` 构造函数、字节校验函数、base64 辅助函数、转码、inspect 设置和常量。Blob 的字节流和文本流、BYOB 读取器以及对象 URL 的注册均可用。通用 URL 解析由全局 [`URL`](/zh/reference/host-apis#url) 提供；任意 Web Stream 的构造仍是单独的依赖 API。参见[二进制数据（英文）](/reference/host-apis#buffer-and-binary-data)和[可运行示例](https://github.com/40oleg/nona/blob/main/site/samples/buffer.mjs)。

## `nona:gui` — Ubuntu native desktop

`nona:gui` provides experimental native GTK windows, retained layout/drawing, buttons, text entry, toggles, focus/shortcuts and asynchronous system folder selection on Ubuntu 24.04 x64 with GTK 4.14. See the shared English [API and installation contract](/reference/gui), [retained API](/reference/gui-elements) and [two-screen example](/examples/gui). Hosted X11/Wayland receipts at scales 1/2 and a live scale change remain pending; stock Ubuntu 20.04 dependencies are unsupported.

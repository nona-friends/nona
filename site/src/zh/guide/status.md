# 状态与路线图

## 当前版本

**v0.38.0**——参见[更新日志](/changelog)（英文）。Nona 仍处于实验阶段：它没有经过安全审计，也不能直接替代 Node.js。

## Test262 审计

截至 2026-12-20，#739 审计尚未完成：候选编译器提交尚未固定，Linux x64 和 Windows x64 均未完成完整审计。pass/fail/skip/timeout/crash 数量尚未测量，并非零；Intl 单独报告。支持契约审计不代表完全符合 ECMAScript。

下列 v0.8.0 数字是 README 中针对 Windows 的历史声明。仅恢复了九份经过筛选的 CI 报告，并非完整审计；回归比较尚未完成。

| Category (v0.8.0, Windows x64) | Archived pass / applicable |
| ------------------------------ | -------------------------- |
| Language                       | 22436 / 22492              |
| Built-ins                      | 15868 / 15933              |
| Atomics                        | 268 / 268                  |
| Annex B                        | 996 / 1016                 |

[Test262: evidence and procedure](/zh/reference/test262).

## 待办工作

语言和库方面的缺口：

- [#44](https://github.com/40oleg/nona/issues/44)——Promise 反应：专用的 promise 类型，以及每个 `then` 对应一条记录。

性能，[路线图](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)的主线：

- 调用与分配：[#47](https://github.com/40oleg/nona/issues/47)（调用开销）、[#48](https://github.com/40oleg/nona/issues/48)（短生命周期对象）、[#235](https://github.com/40oleg/nona/issues/235)（内联）、[#236](https://github.com/40oleg/nona/issues/236)（标量替换）。
- 生成的代码：[#237](https://github.com/40oleg/nona/issues/237)–[#242](https://github.com/40oleg/nona/issues/242)（可选链、`%`、直接调用、类型化数组循环、`switch` 跳转表、暂时性死区检查）。
- 库：[#155](https://github.com/40oleg/nona/issues/155)（`JSON.stringify`）、[#258](https://github.com/40oleg/nona/issues/258)（RegExp 起始位置扫描）、[#262](https://github.com/40oleg/nona/issues/262)（大数组上的 `shift` 和 `splice`）。

完整列表见 [GitHub](https://github.com/40oleg/nona/issues)。

## 详细报告

- [0.17–0.20 的 ES2020 状态](https://github.com/40oleg/nona/blob/main/docs/history/status.md)（俄文）
- [发布历史](/changelog)和[开发日志](https://github.com/40oleg/nona/blob/main/docs/history/development-log.md)（俄文）
- [路线图：参考 V8 的计划与目标架构（英文）](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)
- [0.4–0.20 版本路线图](https://github.com/40oleg/nona/blob/main/docs/history/release-roadmap-0.4-0.20.md)（俄文）

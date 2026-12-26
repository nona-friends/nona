# অবস্থা ও রোডম্যাপ

## বর্তমান রিলিজ

**v0.39.0** — দেখুন [চেঞ্জলগ](/changelog) (ইংরেজিতে)। Nona পরীক্ষামূলক: এর কোনো নিরাপত্তা নিরীক্ষা হয়নি এবং এটি Node.js-এর সরাসরি বিকল্প নয়।

## Test262 নিরীক্ষা

2026-12-20 তারিখে #739 নিরীক্ষা অসম্পূর্ণ: প্রার্থী কম্পাইলারের কমিট স্থির হয়নি এবং Linux x64 বা Windows x64-এর সম্পূর্ণ নিরীক্ষা হয়নি। pass/fail/skip/timeout/crash সংখ্যা মাপা হয়নি, শূন্য নয়; Intl আলাদাভাবে রিপোর্ট করা হয়। সমর্থিত চুক্তির নিরীক্ষা সম্পূর্ণ ECMAScript সামঞ্জস্য নয়।

নিচের v0.8.0 সংখ্যাগুলি Windows-এর জন্য README-এর সংরক্ষিত দাবি। কেবল নয়টি ফিল্টার করা CI রিপোর্ট উদ্ধার হয়েছে, সম্পূর্ণ নিরীক্ষা নয়; রিগ্রেশন তুলনা অসম্পূর্ণ।

| Category (v0.8.0, Windows x64) | Archived pass / applicable |
| ------------------------------ | -------------------------- |
| Language                       | 22436 / 22492              |
| Built-ins                      | 15868 / 15933              |
| Atomics                        | 268 / 268                  |
| Annex B                        | 996 / 1016                 |

[Test262: evidence and procedure](/bn/reference/test262).

## চলমান কাজ

ভাষা ও লাইব্রেরির ঘাটতি:

- [#44](https://github.com/40oleg/nona/issues/44) — Promise reaction: আলাদা promise ধরন এবং প্রতিটি `then`-এর জন্য একটি রেকর্ড।

পারফরম্যান্স, [রোডম্যাপের](https://github.com/40oleg/nona/blob/main/docs/roadmap.md) মূল ধারা:

- কল ও মেমরি বরাদ্দ: [#47](https://github.com/40oleg/nona/issues/47) (কল ওভারহেড), [#48](https://github.com/40oleg/nona/issues/48) (স্বল্পায়ু অবজেক্ট), [#235](https://github.com/40oleg/nona/issues/235) (ইনলাইনিং), [#236](https://github.com/40oleg/nona/issues/236) (scalar replacement)।
- তৈরি কোড: [#237](https://github.com/40oleg/nona/issues/237)–[#242](https://github.com/40oleg/nona/issues/242) (অপশনাল চেইনিং, `%`, সরাসরি কল, typed array লুপ, `switch` jump table, dead-zone যাচাই)।
- লাইব্রেরি: [#155](https://github.com/40oleg/nona/issues/155) (`JSON.stringify`), [#258](https://github.com/40oleg/nona/issues/258) (RegExp শুরুর স্ক্যান), [#262](https://github.com/40oleg/nona/issues/262) (বড় অ্যারেতে `shift` ও `splice`)।

পূর্ণ তালিকা আছে [GitHub-এ](https://github.com/40oleg/nona/issues)।

## বিস্তারিত রিপোর্ট

- [0.17–0.20-এর ES2020 অবস্থা](https://github.com/40oleg/nona/blob/main/docs/history/status.md) (রুশ ভাষায়)
- [রিলিজ ইতিহাস](/changelog) এবং [ডেভেলপমেন্ট লগ](https://github.com/40oleg/nona/blob/main/docs/history/development-log.md) (রুশ ভাষায়)
- [রোডম্যাপ: V8-অনুপ্রাণিত পরিকল্পনা ও লক্ষ্য আর্কিটেকচার (ইংরেজিতে)](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)
- [রিলিজ রোডম্যাপ 0.4–0.20](https://github.com/40oleg/nona/blob/main/docs/history/release-roadmap-0.4-0.20.md) (রুশ ভাষায়)

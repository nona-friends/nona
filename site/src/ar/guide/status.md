# الحالة وخارطة الطريق

## الإصدار الحالي

**v0.38.0**: راجع [سجل التغييرات](/changelog) (بالإنجليزية). Nona مشروع تجريبي: لم يخضع لتدقيق أمني وليس بديلًا مباشرًا لـ Node.js.

## تدقيق Test262

حتى 2026-12-20، لا يزال التدقيق #739 غير مكتمل: لم يُثبّت التزام المترجم المرشح ولم يُنفّذ تدقيق كامل على Linux x64 أو Windows x64. أعداد pass/fail/skip/timeout/crash غير مقاسة وليست صفراً؛ ويُعرض Intl منفصلاً. تدقيق العقد المدعوم لا يعني التوافق الكامل مع ECMAScript.

أرقام v0.8.0 أدناه هي ادعاءات README المؤرشفة لنظام Windows. استُعيدت تسعة تقارير CI مفلترة فقط، وليس التدقيق الكامل؛ ولا تزال مقارنة التراجعات غير مكتملة.

| Category (v0.8.0, Windows x64) | Archived pass / applicable |
| ------------------------------ | -------------------------- |
| Language                       | 22436 / 22492              |
| Built-ins                      | 15868 / 15933              |
| Atomics                        | 268 / 268                  |
| Annex B                        | 996 / 1016                 |

[Test262: evidence and procedure](/ar/reference/test262).

## العمل المفتوح

فجوات اللغة والمكتبة:

- [#44](https://github.com/40oleg/nona/issues/44): ردود فعل Promise: نوع مخصص للوعود وسجل واحد لكل `then`.

الأداء، وهو الخط الرئيسي في [خارطة الطريق](https://github.com/40oleg/nona/blob/main/docs/roadmap.md):

- الاستدعاءات وتخصيص الذاكرة: [#47](https://github.com/40oleg/nona/issues/47) (كلفة الاستدعاء)، و[#48](https://github.com/40oleg/nona/issues/48) (الكائنات قصيرة العمر)، و[#235](https://github.com/40oleg/nona/issues/235) (التضمين inlining)، و[#236](https://github.com/40oleg/nona/issues/236) (الاستبدال السلّمي scalar replacement).
- الشيفرة المولَّدة: [#237](https://github.com/40oleg/nona/issues/237)–[#242](https://github.com/40oleg/nona/issues/242) (التسلسل الاختياري، و`%`، والاستدعاءات المباشرة، وحلقات المصفوفات المنمّطة، وجداول القفز لـ `switch`، وفحوص المنطقة الميتة).
- المكتبة: [#155](https://github.com/40oleg/nona/issues/155) (`JSON.stringify`)، و[#258](https://github.com/40oleg/nona/issues/258) (مسح بداية RegExp)، و[#262](https://github.com/40oleg/nona/issues/262) (`shift` و`splice` على المصفوفات الكبيرة).

القائمة الكاملة على [GitHub](https://github.com/40oleg/nona/issues).

## تقارير تفصيلية

- [حالة ES2020 للإصدارات 0.17–0.20](https://github.com/40oleg/nona/blob/main/docs/history/status.md) (بالروسية)
- [سجل الإصدارات](/changelog) و[سجل التطوير](https://github.com/40oleg/nona/blob/main/docs/history/development-log.md) (بالروسية)
- [خارطة الطريق: خطة مستوحاة من V8 والمعماريات المستهدفة (بالإنجليزية)](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)
- [خارطة طريق الإصدارات 0.4–0.20](https://github.com/40oleg/nona/blob/main/docs/history/release-roadmap-0.4-0.20.md) (بالروسية)

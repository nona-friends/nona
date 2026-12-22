# स्थिति और रोडमैप

## मौजूदा रिलीज़

**v0.39.0** — देखें [चेंजलॉग](/changelog) (अंग्रेज़ी में)। Nona प्रयोगात्मक है: इसका सुरक्षा ऑडिट नहीं हुआ है और यह Node.js का सीधा विकल्प नहीं है।

## Test262 ऑडिट

2026-12-20 को #739 ऑडिट अधूरा है: उम्मीदवार कंपाइलर का कमिट तय नहीं है और Linux x64 या Windows x64 का पूरा ऑडिट नहीं हुआ है। pass/fail/skip/timeout/crash की संख्याएँ मापी नहीं गई हैं, वे शून्य नहीं हैं; Intl अलग रिपोर्ट होता है। समर्थित अनुबंध का ऑडिट पूर्ण ECMAScript अनुरूपता नहीं है।

नीचे v0.8.0 के आँकड़े Windows के लिए README के संग्रहित दावे हैं। केवल नौ फ़िल्टर किए गए CI रिपोर्ट मिले हैं, पूरा ऑडिट नहीं; रिग्रेशन की तुलना अधूरी है।

| Category (v0.8.0, Windows x64) | Archived pass / applicable |
| ------------------------------ | -------------------------- |
| Language                       | 22436 / 22492              |
| Built-ins                      | 15868 / 15933              |
| Atomics                        | 268 / 268                  |
| Annex B                        | 996 / 1016                 |

[Test262: evidence and procedure](/hi/reference/test262).

## खुला काम

भाषा और लाइब्रेरी की कमियाँ:

- [#44](https://github.com/40oleg/nona/issues/44) — Promise रिएक्शन: समर्पित promise प्रकार और हर `then` के लिए एक रिकॉर्ड।

प्रदर्शन, [रोडमैप](https://github.com/40oleg/nona/blob/main/docs/roadmap.md) की मुख्य दिशा:

- कॉल और आवंटन: [#47](https://github.com/40oleg/nona/issues/47) (कॉल ओवरहेड), [#48](https://github.com/40oleg/nona/issues/48) (अल्पजीवी ऑब्जेक्ट), [#235](https://github.com/40oleg/nona/issues/235) (इनलाइनिंग), [#236](https://github.com/40oleg/nona/issues/236) (स्केलर रिप्लेसमेंट)।
- जनरेट किया गया कोड: [#237](https://github.com/40oleg/nona/issues/237)–[#242](https://github.com/40oleg/nona/issues/242) (ऑप्शनल चेनिंग, `%`, सीधी कॉल, typed-array लूप, `switch` जंप टेबल, डेड-ज़ोन जाँचें)।
- लाइब्रेरी: [#155](https://github.com/40oleg/nona/issues/155) (`JSON.stringify`), [#258](https://github.com/40oleg/nona/issues/258) (RegExp स्टार्ट स्कैन), [#262](https://github.com/40oleg/nona/issues/262) (बड़े ऐरे पर `shift` और `splice`)।

पूरी सूची [GitHub](https://github.com/40oleg/nona/issues) पर है।

## विस्तृत रिपोर्ट

- [0.17–0.20 के लिए ES2020 स्थिति](https://github.com/40oleg/nona/blob/main/docs/history/status.md) (रूसी में)
- [रिलीज़ इतिहास](/changelog) और [डेवलपमेंट लॉग](https://github.com/40oleg/nona/blob/main/docs/history/development-log.md) (रूसी में)
- [रोडमैप: V8 से प्रेरित योजना और लक्ष्य आर्किटेक्चर (अंग्रेज़ी में)](https://github.com/40oleg/nona/blob/main/docs/roadmap.md)
- [रिलीज़ रोडमैप 0.4–0.20](https://github.com/40oleg/nona/blob/main/docs/history/release-roadmap-0.4-0.20.md) (रूसी में)

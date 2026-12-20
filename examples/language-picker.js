// nona build examples/language-picker.js --intl-locales=en,ru -o picker.exe
const choices = ["en-US", "en-GB", "ru-RU"];
for (const locale of Intl.DisplayNames.supportedLocalesOf(["en", "ru"])) {
    const languages = new Intl.DisplayNames(locale, { type: "language" });
    const regions = new Intl.DisplayNames(locale, { type: "region" });
    console.log(locale);
    for (const choice of choices) {
        const tag = new Intl.Locale(choice);
        console.log(
            choice,
            languages.of(tag.language),
            "-",
            regions.of(tag.region),
        );
    }
}

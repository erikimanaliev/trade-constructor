<div align="center">

<a href="https://erikimanaliev.github.io/trade-constructor/?lang=en">
<picture>
  <source media="(max-width: 600px)" srcset=".github/assets/header-en-phone.svg">
  <img src=".github/assets/header-en.svg" width="100%" alt="Foreign Trade Builder. Trade indicators and models for any country, no code, with formulas and sources. A crane sets a blue container down and then lifts it again.">
</picture>
</a>

<br><br>

<a href="https://erikimanaliev.github.io/trade-constructor/?lang=en"><img src=".github/assets/open-en.svg" height="60" alt="Open the site"></a>

<br>

[Русский](README.md) &nbsp;·&nbsp; **English**

</div>

<br>

Choose an indicator or an econometric model, a country, a product and years. The site calculates right away, draws the chart and shows the formula, and you can download the result together with the methodology.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset=".github/assets/demo-en-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/demo-en-still.webp">
  <source media="(max-width: 600px)" srcset=".github/assets/demo-en-phone.webp">
  <img src=".github/assets/demo-en.webp" width="100%" alt="Recording of the site. The HHI concentration index is found in the list of indicators, the chart of Russia's imports is recalculated, then a gravity model of trade for 2019 opens with its estimates and a comparison of actual and modelled trade.">
</picture>

## What it does

- **93 indicators.** Shares, growth, RCA, concentration, prices and volumes, tariffs, economic complexity, services, remittances, investment.
- **Models.** Gravity, country panels, monthly series and a one-year forecast.
- **Custom formula.** Build a calculation from ready-made functions, with a step-by-step explanation.
- **28 ready-made calculations.** Open any of them and change whatever you like.
- **Export.** Excel with formulas, Word with the methodology and sources, PNG, SVG, CSV.

If there is too little data, if there are gaps, or if a conclusion does not follow from the calculation, the site says so next to the result.

<details>
<summary><b>Full list of indicators, models and tests</b></summary>
<br>

**Indicators.** Shares and growth, elasticity, structural change, technology level, survival of trade links, RCA, concentration, prices and volumes, tariffs, diversity, economic complexity, intra-industry trade, mirror statistics gaps, possible re-exports, trade in services, remittances, direct investment and others. Each has its formula, conditions of use and literature on the [Indicators](https://erikimanaliev.github.io/trade-constructor/?lang=en#/m) page.

**Models.** Gravity (PPML and OLS), country panels, monthly series, instrumental variables, random effects, first differences and the between estimator with the Hausman test, quantile regression, dynamic panels (difference and system GMM), synthetic control with placebo tests. Fixed effects, six kinds of standard errors, a check for the most influential observation.

**Tests for monthly series.** Unit root, cointegration, Granger causality and impulse responses, structural breaks. The one-year forecast comes with intervals and is tested on past months against a simple forecast.

</details>

## Where the data come from

BACI, Gravity and MAcMap (CEPII), the World Bank, UN Comtrade, the Bank of Russia and the EIA. They update themselves through GitHub Actions on each source's own schedule. If there is nothing new, or the new data fail the checks, the site stays on the previous version.

> Russia and Belarus have not reported data to the UN since 2022. Their trade is calculated from partners' reports, and their trade with each other in these years is unknown. The site says so next to the result.

<details>
<summary><b>Terms of use of the data</b></summary>
<br>

When you use the data, please cite the sources.

| Source | Terms |
|---|---|
| BACI and Gravity, CEPII | [Etalab 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/) |
| MAcMap-HS6, CEPII | [CC BY-NC-SA](https://creativecommons.org/licenses/by-nc-sa/4.0/), **non-commercial use only** |
| World Bank | [CC BY 4.0](https://datacatalog.worldbank.org/public-licenses#cc-by) |
| UN Comtrade | free site, fewer than 100,000 records, credited as "Source: UN Comtrade" ([rules](https://uncomtrade.org/docs/re-dissemination-of-data/)) |
| Bank of Russia | may be copied [with a link to the source](https://www.cbr.ru/about/) |
| Brent oil, EIA | public domain, [ODC-PDDL](https://opendatacommons.org/licenses/pddl/) |

The update schedule, versions and details of each dataset are in [docs/data.md](docs/data.md) (in Russian).

</details>

## How the calculations are checked

Every calculation is done a second time, with different code and from the source data. On GitHub this happens automatically, and if the numbers disagree the site is not updated.

The [Verification](https://erikimanaliev.github.io/trade-constructor/?lang=en#/check) page compares the site's numbers with the source files, with publications by WITS, UN Comtrade and the Bank of Russia, and with a separate recalculation in Python and R. Where the numbers differ, it says why.

<details>
<summary><b>Run the check yourself</b></summary>
<br>

```
python verify/run.py
```

You need Node.js, Python and R. The first run downloads the BACI source archives, about 5 GB. What to install and what exactly is compared is described in [verify/README.md](verify/README.md) (in Russian).

</details>

## Run it locally

```
npm ci
npm run dev
```

<details>
<summary><b>Tests, build and project structure</b></summary>
<br>

```
npm test           # tests of the calculations
npm run build      # type check, all ready-made calculations and a build in dist/
```

The build in `dist/` can be moved to any hosting. Paths are relative, fonts and libraries are inside.

The data loaders are in `pipeline/` (Python). The Comtrade key is stored only in GitHub Secrets under the name given in `.github/workflows/comtrade.yml`.

How everything is put together is described in [docs/architecture.md](docs/architecture.md) (in Russian).

</details>

## Author

Erik Timurovich Imanaliev, [erikimanaliev14@gmail.com](mailto:erikimanaliev14@gmail.com), Telegram [@erikimanaliev](https://t.me/erikimanaliev)

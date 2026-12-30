import type { RefId } from '../outcome';

/**
 * Как сверена формула или метод с каждой работой из списка литературы (декабрь 2026 года).
 * text: прочитан сам источник или его открытая версия, url ведёт на неё.
 * other: сам источник не прочитан, определение сверено по открытой работе, которая его приводит.
 * code: сам источник не прочитан, метод сверен по описанию или исходному коду программы.
 * Если записи нет, источник открыть не удалось, и на сайте об этом сказано.
 */
export type Read = { how: 'text' | 'other' | 'code'; url: string; by?: string };

const text = (url: string): Read => ({ how: 'text', url });
const other = (by: string, url: string): Read => ({ how: 'other', by, url });
const code = (by: string, url: string): Read => ({ how: 'code', by, url });

const YOTOV = 'https://www.wto.org/english/res_e/booksp_e/advancedwtounctad2016_e.pdf';
const ROODMAN = 'https://www.cgdev.org/sites/default/files/11619_file_HowtoDoxtabond8_with_foreword_0.pdf';
const LAURSEN = 'https://scispace.com/pdf/revealed-comparative-advantage-and-the-alternatives-as-3h64jbw8u5.pdf';
const CADOT = 'http://www.wti.org/media/filer_public/fe/de/fede9c81-1e7f-451f-aacb-7089853772b6/rest_a_00078.pdf';
// Файл назван по изданию 2007 года, а внутри исправленное издание 2009 года, ST/ESCAP/2559
const ESCAP = 'https://digitallibrary.un.org/record/630132/files/ST_ESCAP_2491-EN.pdf';
const FF97 = 'https://www.cepii.fr/PDF_PUB/wp/1997/wp1997-01.pdf';
const NETWORK = 'https://www.cepii.fr/PDF_PUB/wp/2013/wp2013-24.pdf';
const COMPLEXITY = 'https://github.com/harvard-growth-lab/py-ecomplexity';
const STATSMODELS = 'https://github.com/statsmodels/statsmodels';
const LINEARMODELS = 'https://github.com/bashtage/linearmodels';

export const READ: Record<RefId, Read> = {
  // Сравнительные преимущества
  balassa1965: other('World Bank, WITS', 'https://wits.worldbank.org/wits/wits/witshelp/Content/Utilities/e1.trade_indicators.htm'),
  laursen2015: text(LAURSEN),
  yu2009: other('arXiv 1908.04852', 'https://arxiv.org/abs/1908.04852'),
  hoen2006: text('https://core.ac.uk/download/519199121.pdf'),
  dalum1998: other('Laursen, 2015', LAURSEN),
  vollrath1991: other('Open Economies Review, 2021', 'https://link.springer.com/article/10.1007/s11079-021-09636-4'),
  lafay1992: other('Zaghini, 2003', 'https://www.ecb.europa.eu/pub/pdf/scpwps/ecbwp249.pdf'),
  zaghini2003: text('https://www.ecb.europa.eu/pub/pdf/scpwps/ecbwp249.pdf'),
  widodo2009: other('Widodo, Setyastuti, Adiningsih, 2018', 'https://mpra.ub.uni-muenchen.de/87171/1/MPRA_paper_87171.pdf'),
  krugman1991: other('Palan, 2010', 'https://www.fiw.ac.at/wp-content/uploads/2023/02/N_062-Palan.pdf'),
  edwards2002: other('University of Cape Town', 'https://open.uct.ac.za/bitstreams/f155e328-ab46-4fb4-a7af-8cd0af94eee4/download'),

  // Концентрация и разнообразие
  hirschman1964: other('U.S. Department of Justice', 'https://www.justice.gov/atr/herfindahl-hirschman-index'),
  theil1967: other('Cadot, Carrère, Strauss-Kahn, 2011', CADOT),
  shannon1948: other('UN ESCAP, 2007', ESCAP),
  cadot2011: text(CADOT),
  hummels2005: text('https://business.purdue.edu/faculty/hummelsd/papers/Final%20AER%20Version.pdf'),
  merger2023: text('https://www.justice.gov/atr/merger-guidelines/applying-merger-guidelines/guideline-1'),
  dojhhi: text('https://www.justice.gov/atr/herfindahl-hirschman-index'),
  unctadconc: text('https://unctadstat.unctad.org/EN/IndicatorsExplained/statie2019d1_en.pdf'),
  unctaddiv: other('World Bank, WITS', 'https://wits.worldbank.org/wits/wits/witshelp/Content/Utilities/e1.trade_indicators.htm'),

  // Сходство, интенсивность, регионы
  finger1979: other('Federal Reserve Bank of St. Louis, 2026', 'https://doi.org/10.20955/wp.2026.001'),
  michaely1996: text('https://documents1.worldbank.org/curated/en/934301468773398976/pdf/multi0page.pdf'),
  brown1949: other('Drysdale, Garnaut, 1982', 'https://scispace.com/pdf/trade-intensities-and-the-analysis-of-bilateral-trade-flows-54j0vv8lpk.pdf'),
  kojima1964: other('Drysdale, Garnaut, 1982', 'https://scispace.com/pdf/trade-intensities-and-the-analysis-of-bilateral-trade-flows-54j0vv8lpk.pdf'),
  drysdale1982: text('https://scispace.com/pdf/trade-intensities-and-the-analysis-of-bilateral-trade-flows-54j0vv8lpk.pdf'),
  yeats1998: text('https://documents1.worldbank.org/curated/en/393681468773374024/pdf/multi0page.pdf'),
  iapadre2009: text('https://cris.unu.edu/sites/cris.unu.edu/files/W-2009-9.pdf'),
  mikic2007: text(ESCAP),
  wits: text('https://wits.worldbank.org/wits/wits/witshelp/Content/Utilities/e1.trade_indicators.htm'),
  witsoutcomes: text('https://wits.worldbank.org/WITS/WITS/TradeIndicatorsHelp/TradeOutcomes_Help.htm'),
  practical2012: text('https://unctad.org/system/files/official-document/gds2012d2_ch1_en.pdf'),

  // Простые отношения, колебания и сдвиги
  constantinescu2020: text('https://openknowledge.worldbank.org/bitstreams/864fccba-3024-580c-a667-6f6034abc981/download'),
  cariolle2015: other('FERDI, I14', 'https://ferdi.fr/dl/df-ffDuTsM2SZQq6ftuTVVBGV5C/ferdi-i14-measuring-macroeconomic-volatility.pdf'),
  belova2024: text('https://statecon.rea.ru/jour/article/download/1786/1383'),
  nasibulin2009: text('https://vestnik.sseu.ru/view_pdf.php?pdf=2265'),
  hirschman1945: other('Liu, Yang, 2024', 'https://conference.nber.org/conf_papers/f198783/f198783.pdf'),
  itcmap2014: text('https://www.trademap.org/Docs/TradeMap-embedded_malawi-UserGuide-EN.pdf'),
  carrere2005: text('https://access.archive-ouverte.unige.ch/access/metadata/05dacfa0-44e3-4452-8c2a-9e1a1ea5b117/download'),
  novy2013: other('World Bank, WPS 6309', 'https://documents1.worldbank.org/curated/en/816351468338515230/pdf/wps6309.pdf'),
  unctadtot: text('https://unctad.org/system/files/official-document/tdstat47_FS04_en.pdf'),
  wdi: text('https://databank.worldbank.org/source/world-development-indicators'),

  // Группировки товаров
  lall2000: text('https://www.qeh.ox.ac.uk/sites/default/files/pdf_docs/qehwps44.pdf'),
  commodity2025: text('https://unctad.org/publication/state-commodity-dependence-2025'),
  bec2002: text('https://unstats.un.org/unsd/publication/SeriesM/SeriesM_53rev4e.pdf'),

  // Внутриотраслевая торговля
  grubel1975: other('Fontagné, Freudenberg, 1997', FF97),
  brulhart1994: text('https://people.unil.ch/mariusbrulhart/files/2023/02/wwa94.pdf'),
  greenaway1995: other('Fontagné, Freudenberg, 1997', FF97),
  greenaway1994: other('Fontagné, Freudenberg, 1997', FF97),
  fontagne2006: text('https://www.cepii.fr/PDF_PUB/wp/2005/wp2005-10.pdf'),

  // Цены и количество
  xpi2009: other('United Nations, Series M No. 69', 'https://unstats.un.org/unsd/publication/SeriesM/SeriesM_69E.pdf'),

  // Сложность экономики, динамика, сети
  hidalgo2007: text('https://arxiv.org/pdf/0708.2090'),
  hidalgo2009: text('https://arxiv.org/pdf/0909.3890'),
  hausmann2014: code('ecomplexity', COMPLEXITY),
  hausmann2007: text('https://www.nber.org/papers/w11905'),
  leamer1970: other('Universitas Gadjah Mada', 'https://journal.ugm.ac.id/jieb/article/download/6337/21505'),
  ahmadi2006: text('https://ageconsearch.umn.edu/record/116983/files/j.1467-8489.2006.00364.x.pdf'),
  debenedictis2011: other('De Benedictis et al., 2013', NETWORK),
  brin1998: text('https://www.site.uottawa.ca/~stan/csi5389/readings/google.pdf'),
  bonacich1972: other('De Benedictis et al., 2013', NETWORK),
  besedes2006: other('Besedeš, Prusa, 2003', 'https://www.nber.org/papers/w9936'),
  kaplan1958: other('Besedeš, Prusa, 2003', 'https://www.nber.org/papers/w9936'),
  hess2012: text('https://ifn.se/media/obenkrda/wp829.pdf'),

  // Зависимость от поставщиков, реэкспорт
  ec2021: text('https://www.parlament.gv.at/dokument/XXVII/EU/60419/imfname_11064800.pdf'),
  vicard2023: text('https://www.cepii.fr/PDF_PUB/pb/2023/pb2023-41.pdf'),
  chupilkin2025: text('https://users.ox.ac.uk/~econ0247/Roundabout.pdf'),
  feenstra2004: text('https://gps.ucsd.edu/_files/faculty/hanson/hanson_publication_it_hong-kong.pdf'),
  eec2018: text('https://eec.eaeunion.org/comission/department/dep_stat/union_stat/metadata/metodology/intra.php'),

  // Пошлины
  guimbard2012: text('https://www.cepii.fr/PDF_PUB/wp/2012/wp2012-10.pdf'),
  'wdi-tariff': text('https://data.worldbank.org/indicator/TM.TAX.MRCH.WM.AR.ZS'),

  // Гравитация
  anderson2003: other('Yotov et al., 2016', YOTOV),
  head2014: other('Yotov et al., 2016', YOTOV),
  yotov2016: text(YOTOV),
  silva2006: other('Santos Silva, Tenreyro, 2022', 'https://personal.lse.ac.uk/TENREYRO/Log15.pdf'),
  correia2020: text('https://arxiv.org/pdf/1903.01690'),

  // Ошибки оценок и проверки
  newey1987: code('statsmodels', STATSMODELS),
  driscoll1998: code('linearmodels', LINEARMODELS),
  cameron2011: text('https://cameron.econ.ucdavis.edu/research/CGM_twoway_ALL_13may2008.pdf'),
  hausman1978: code('plm', 'https://github.com/cran/plm'),
  swamy1972: code('linearmodels', LINEARMODELS),
  nickell1981: other('Roodman, 2009', ROODMAN),
  arellano1991: other('Roodman, 2009', ROODMAN),
  blundell1998: other('Roodman, 2009', ROODMAN),
  windmeijer2005: other('Roodman, 2009', ROODMAN),
  roodman2009: text(ROODMAN),
  koenker1978: code('quantreg', 'https://github.com/cran/quantreg'),
  koenker1999: code('statsmodels', STATSMODELS),
  parente2016: text('https://core.ac.uk/download/74369396.pdf'),
  andrews1993: other('Estrella, Rodrigues, 2005', 'https://www.newyorkfed.org/medialibrary/media/research/staff_reports/sr232.pdf'),
  estrella2003: other('Estrella, Rodrigues, 2005', 'https://www.newyorkfed.org/medialibrary/media/research/staff_reports/sr232.pdf'),
  lind2010: text('https://sv.uio.no/econ/english/research/publications/Memoranda/pdf-files/2007/Memo-21-2007.pdf'),

  // Временные ряды
  dickey1979: code('statsmodels', STATSMODELS),
  mackinnon1994: code('statsmodels', STATSMODELS),
  kpss1992: code('statsmodels', STATSMODELS),
  hobijn2004: code('statsmodels', STATSMODELS),
  engle1987: code('statsmodels', STATSMODELS),
  johansen1991: other('MacKinnon, Haug, Michelis, 1999', 'https://yorku.ca/wp-content/uploads/sites/205/2020/10/96-07.pdf'),
  mackinnon1999: text('https://yorku.ca/wp-content/uploads/sites/205/2020/10/96-07.pdf'),
  pesaran2001: code('ARDL', 'https://github.com/cran/ARDL'),
  granger1969: code('vars', 'https://github.com/cran/vars'),
  toda1995: other('University of Victoria, EWP0305', 'https://uvic.ca/socialsciences/economics/_assets/docs/econometrics/ewp0305.pdf'),
  bai2003: code('strucchange', 'https://github.com/cran/strucchange'),
  abadie2010: other('Abadie, 2021', 'https://conference.nber.org/confer/2021/SI2021/Abadie_2021.pdf'),
  abadie2021: text('https://conference.nber.org/confer/2021/SI2021/Abadie_2021.pdf'),
  ferman2021: text('https://arxiv.org/pdf/1911.08521'),
  diebold1995: other('Harvey, Leybourne, Whitehouse, 2017', 'https://nottingham-repository.worktribe.com/OutputFile/892033'),
  harvey1997: other('Harvey, Leybourne, Whitehouse, 2017', 'https://nottingham-repository.worktribe.com/OutputFile/892033'),
  hyndman2006: other('arXiv 2203.10716', 'https://arxiv.org/pdf/2203.10716'),

  // Данные
  gaulier2010: text('https://www.cepii.fr/PDF_PUB/wp/2010/wp2010-23.pdf'),
  conte2022: text('https://www.cepii.fr/PDF_PUB/wp/2022/wp2022-05.pdf'),
  marini2018: text('https://www.imf.org/-/media/files/publications/wp/2018/wp1816.pdf.md'),
  unsd2019: text('https://comtradeapi.un.org/files/v1/app/wiki/Guidelines_on_Analyzing_and_Reducing_Bilateral_Asymmetry-23_Apr_2019.pdf'),
  imts2010: text('https://unstats.un.org/unsd/trade/eg-imts/IMTS%202010%20(English).pdf'),
  // Три группы валют названы в самой таблице Банка России, по ним её и разбирает загрузчик
  cbrsettle: text('https://www.cbr.ru/vfs/statistics/credit_statistics/cur_str_new.xlsx'),
};

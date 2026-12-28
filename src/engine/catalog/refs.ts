import type { RefId } from '../outcome';

/**
 * Литература и документы, на которые опираются показатели и модели.
 * Выходные данные каждой записи сверены с сайтами издательств, RePEc и каталогами библиотек.
 */
export interface Ref {
  id: RefId;
  /** Как в списке литературы: «Hausmann R., Hwang J., Rodrik D.» */
  authors: string;
  year: number;
  title: string;
  /** Журнал, том, номер и страницы или место и издательство */
  where: string;
  doi?: string;
  url?: string;
  bibtex: string;
}

type Link = { doi?: string; url?: string };

/** «Santos Silva J.» -> «Santos Silva, J.» */
const bibName = (a: string) => a.replace(/^(.+?)((?:\s\p{Lu}[\p{L}.-]*\.)+)$/u, (_, last: string, initials: string) => `${last},${initials}`);
const tex = (s: string) => s.replace(/&/g, '\\&').replace(/%/g, '\\%').replace(/«|“/g, '``').replace(/»|”/g, "''").replace(/–/g, '--');

function make(id: RefId, kind: string, names: string[], year: number, title: string, where: string, fields: Record<string, string | undefined>, link: Link): Ref {
  const all: Record<string, string | undefined> = { author: names.map(bibName).join(' and '), title: `{${title}}`, year: String(year), ...fields, ...link };
  const body = Object.entries(all).flatMap(([k, v]) => (v ? [`  ${k} = {${k === 'url' || k === 'doi' ? v : tex(v)}}`] : []));
  return { id, authors: names.join(', '), year, title, where, ...link, bibtex: `@${kind}{${id},\n${body.join(',\n')}\n}` };
}

const article = (id: RefId, names: string[], year: number, title: string, journal: string, volume: string, number: string, pages: string, link: Link) =>
  make(id, 'article', names, year, title, `${journal}, ${volume}${number && `(${number})`}, ${pages.includes('–') ? 'pp.' : 'p.'} ${pages}`, { journal, volume, number, pages }, link);
const book = (id: RefId, names: string[], year: number, title: string, address: string, publisher: string, link: Link = {}) =>
  make(id, 'book', names, year, title, `${address}: ${publisher}`, { publisher, address }, link);
const chapter = (id: RefId, names: string[], year: number, title: string, booktitle: string, editors: string[], address: string, publisher: string, pages: string, link: Link = {}) =>
  make(id, 'incollection', names, year, title, `In: ${editors.join(', ')}${editors.length ? ' (eds.) ' : ''}${booktitle}. ${address}: ${publisher}, pp. ${pages}`, { booktitle, editor: editors.map(bibName).join(' and '), publisher, address, pages }, link);
const paper = (id: RefId, names: string[], year: number, title: string, institution: string, number: string, link: Link = {}) =>
  make(id, 'techreport', names, year, title, `${institution}, ${number}`, { institution, number }, link);
/** Документ организации: справочник, методика, страница с определением */
const document = (id: RefId, owner: string, year: number, title: string, where: string, link: Link) => {
  const r = make(id, 'misc', [owner], year, title, where, { howpublished: where }, link);
  return { ...r, bibtex: r.bibtex.replace(`author = {${tex(owner)}}`, `author = {{${tex(owner)}}}`) };
};

const LIST: Ref[] = [
  // ---------- Сравнительные преимущества ----------
  article('guimbard2012', ['Guimbard H.', 'Jean S.', 'Mimouni M.', 'Pichot X.'], 2012, 'MAcMap-HS6 2007, an exhaustive and consistent measure of applied protection in 2007', 'International Economics', '130', '', '99–122', { url: 'https://ideas.repec.org/a/cii/cepiie/2012-q2-130-5.html' }),
  article('fontagne2022', ['Fontagné L.', 'Guimbard H.', 'Orefice G.'], 2022, 'Tariff-based product-level trade elasticities', 'Journal of International Economics', '137', '', '103593', { doi: '10.1016/j.jinteco.2022.103593' }),
  article('balassa1965', ['Balassa B.'], 1965, 'Trade Liberalisation and “Revealed” Comparative Advantage', 'The Manchester School', '33', '2', '99–123', { doi: '10.1111/j.1467-9957.1965.tb00050.x' }),
  article('laursen2015', ['Laursen K.'], 2015, 'Revealed comparative advantage and the alternatives as measures of international specialization', 'Eurasian Business Review', '5', '1', '99–115', { doi: '10.1007/s40821-015-0017-1' }),
  article('yu2009', ['Yu R.', 'Cai J.', 'Leung P.'], 2009, 'The normalized revealed comparative advantage index', 'The Annals of Regional Science', '43', '1', '267–282', { doi: '10.1007/s00168-008-0213-3' }),
  article('hoen2006', ['Hoen A.R.', 'Oosterhaven J.'], 2006, 'On the measurement of comparative advantage', 'The Annals of Regional Science', '40', '3', '677–691', { doi: '10.1007/s00168-006-0076-4' }),
  article('dalum1998', ['Dalum B.', 'Laursen K.', 'Villumsen G.'], 1998, 'Structural Change in OECD Export Specialisation Patterns: de-specialisation and “stickiness”', 'International Review of Applied Economics', '12', '3', '423–443', { doi: '10.1080/02692179800000017' }),
  article('vollrath1991', ['Vollrath T.L.'], 1991, 'A theoretical evaluation of alternative trade intensity measures of revealed comparative advantage', 'Weltwirtschaftliches Archiv', '127', '2', '265–280', { doi: '10.1007/BF02707986' }),
  chapter('lafay1992', ['Lafay G.'], 1992, 'The measurement of revealed comparative advantages', 'International Trade Modelling', ['Dagenais M.G.', 'Muet P.-A.'], 'London', 'Chapman & Hall', '209–234'),
  paper('zaghini2003', ['Zaghini A.'], 2003, 'Trade advantages and specialisation dynamics in acceding countries', 'European Central Bank', 'Working Paper No. 249', { url: 'https://www.ecb.europa.eu/pub/pdf/scpwps/ecbwp249.pdf' }),
  article('widodo2009', ['Widodo T.'], 2009, 'Comparative Advantage: Theory, Empirical Measures and Case Studies', 'Review of Economic and Business Studies', '4', '', '57–82', { url: 'https://ideas.repec.org/a/aic/revebs/y2009i4widodot.html' }),
  article('hinloopen2001', ['Hinloopen J.', 'van Marrewijk C.'], 2001, 'On the empirical distribution of the Balassa index', 'Weltwirtschaftliches Archiv', '137', '1', '1–35', { doi: '10.1007/BF02707598' }),
  book('krugman1991', ['Krugman P.'], 1991, 'Geography and Trade', 'Cambridge, MA', 'MIT Press'),

  // ---------- Концентрация и разнообразие ----------
  article('hirschman1964', ['Hirschman A.O.'], 1964, 'The Paternity of an Index', 'American Economic Review', '54', '5', '761–762', { url: 'https://www.jstor.org/stable/1818582' }),
  book('theil1967', ['Theil H.'], 1967, 'Economics and Information Theory', 'Amsterdam', 'North-Holland'),
  article('shannon1948', ['Shannon C.E.'], 1948, 'A Mathematical Theory of Communication', 'Bell System Technical Journal', '27', '3', '379–423', { doi: '10.1002/j.1538-7305.1948.tb01338.x' }),
  article('cadot2011', ['Cadot O.', 'Carrère C.', 'Strauss-Kahn V.'], 2011, 'Export Diversification: What’s behind the Hump?', 'Review of Economics and Statistics', '93', '2', '590–605', { doi: '10.1162/REST_a_00078' }),
  article('imbs2003', ['Imbs J.', 'Wacziarg R.'], 2003, 'Stages of Diversification', 'American Economic Review', '93', '1', '63–86', { doi: '10.1257/000282803321455160' }),
  article('hummels2005', ['Hummels D.', 'Klenow P.J.'], 2005, 'The Variety and Quality of a Nation’s Exports', 'American Economic Review', '95', '3', '704–723', { doi: '10.1257/0002828054201396' }),
  document('merger2023', 'U.S. Department of Justice and the Federal Trade Commission', 2023, 'Merger Guidelines', 'Washington, DC, December 18, 2023. Guideline 1', { url: 'https://www.justice.gov/atr/merger-guidelines/applying-merger-guidelines/guideline-1' }),
  document('dojhhi', 'U.S. Department of Justice, Antitrust Division', 2024, 'Herfindahl-Hirschman Index', 'justice.gov, updated January 17, 2024', { url: 'https://www.justice.gov/atr/herfindahl-hirschman-index' }),
  document('unctadconc', 'UNCTAD', 2019, 'Export concentration index of countries: UNCTADstat Indicators Explained', 'UNCTADstat, statie2019d1', { url: 'https://unctadstat.unctad.org/EN/IndicatorsExplained/statie2019d1_en.pdf' }),
  document('unctaddiv', 'UNCTAD', 2025, 'Merchandise: Product concentration and diversification indices of exports and imports, annual', 'UNCTADstat', { url: 'https://unctadstat.unctad.org/datacentre/reportInfo/US.ConcentDiversIndices' }),

  // ---------- Сходство, интенсивность, регионы ----------
  article('finger1979', ['Finger J.M.', 'Kreinin M.E.'], 1979, 'A Measure of “Export Similarity” and Its Possible Uses', 'The Economic Journal', '89', '356', '905–912', { doi: '10.2307/2231506' }),
  paper('michaely1996', ['Michaely M.'], 1996, 'Trade Preferential Agreements in Latin America: An Ex-Ante Assessment', 'World Bank', 'Policy Research Working Paper No. 1583', { url: 'https://documents1.worldbank.org/curated/en/934301468773398976/pdf/multi0page.pdf' }),
  book('brown1949', ['Brown A.J.'], 1949, 'Applied Economics: Aspects of the World Economy in War and Peace', 'London', 'George Allen & Unwin'),
  article('kojima1964', ['Kojima K.'], 1964, 'The Pattern of International Trade among Advanced Countries', 'Hitotsubashi Journal of Economics', '5', '1', '16–36', { url: 'https://ideas.repec.org/r/hit/hitjec/v5y1964i1p16-36.html' }),
  article('drysdale1982', ['Drysdale P.', 'Garnaut R.'], 1982, 'Trade Intensities and the Analysis of Bilateral Trade Flows in a Many-Country World: A Survey', 'Hitotsubashi Journal of Economics', '22', '2', '62–84', { url: 'https://ideas.repec.org/r/hit/hitjec/v22y1982i2p62-84.html' }),
  article('yeats1998', ['Yeats A.J.'], 1998, 'Does Mercosur’s Trade Performance Raise Concerns about the Effects of Regional Trade Arrangements?', 'The World Bank Economic Review', '12', '1', '1–28', { url: 'https://ideas.repec.org/a/oup/wbecrv/v12y1998i1p1-28.html' }),
  paper('iapadre2009', ['Iapadre L.', 'Tironi F.'], 2009, 'Measuring Trade Regionalisation: The Case of Asia', 'UNU-CRIS', 'Working Paper W-2009/9'),
  book('mikic2007', ['Mikic M.', 'Gilbert J.'], 2007, 'Trade Statistics in Policymaking: A Handbook of Commonly Used Trade Indices and Indicators', 'Bangkok', 'United Nations ESCAP, ST/ESCAP/2491', { url: 'https://digitallibrary.un.org/record/630132/files/ST_ESCAP_2491-EN.pdf' }),
  document('wits', 'World Bank', 2024, 'Trade Indicators', 'World Integrated Trade Solution (WITS), Online Help', { url: 'https://wits.worldbank.org/wits/wits/witshelp/Content/Utilities/e1.trade_indicators.htm' }),
  document('practical2012', 'WTO and UNCTAD', 2012, 'A Practical Guide to Trade Policy Analysis', 'Geneva: World Trade Organization, Chapter 1', { url: 'https://unctad.org/system/files/official-document/gds2012d2_ch1_en.pdf' }),

  // ---------- Простые отношения, колебания и сдвиги ----------
  article('constantinescu2020', ['Constantinescu C.', 'Mattoo A.', 'Ruta M.'], 2020, 'The Global Trade Slowdown: Cyclical or Structural?', 'The World Bank Economic Review', '34', '1', '121–142', { doi: '10.1093/wber/lhx027' }),
  article('cariolle2015', ['Cariolle J.', 'Goujon M.'], 2015, 'Measuring Macroeconomic Instability: A Critical Survey Illustrated with Exports Series', 'Journal of Economic Surveys', '29', '1', '1–26', { doi: '10.1111/joes.12036' }),
  article('belova2024', ['Белова Т.Н.'], 2024, 'Индексный метод оценки структурных сдвигов в экономике: вопросы теории и практики', 'Статистика и экономика', '21', '1', '4–14', { doi: '10.21686/2500-3925-2024-1-4-14' }),
  article('nasibulin2009', ['Насибулин Р.Р.'], 2009, 'Оценка инерционной и структурных составляющих индекса стоимости продукции и услуг видов экономической деятельности', 'Вестник Самарского государственного экономического университета', '4', '54', '51–56', { url: 'https://vestnik.sseu.ru/view_pdf.php?pdf=2265' }),
  article('edwards2002', ['Edwards L.', 'Schoer V.'], 2002, 'Measures of Competitiveness: A Dynamic Approach to South Africa’s Trade Performance in the 1990s', 'South African Journal of Economics', '70', '6', '1008–1046', { doi: '10.1111/j.1813-6982.2002.tb00055.x' }),
  book('hirschman1945', ['Hirschman A.O.'], 1945, 'National Power and the Structure of Foreign Trade', 'Berkeley', 'University of California Press'),
  document('itcmap2014', 'International Trade Centre', 2014, 'Trade Map User Guide', 'Geneva: ITC Market Analysis and Research, December 2014. Equation 3', { url: 'https://www.trademap.org/Docs/TradeMap-embedded_malawi-UserGuide-EN.pdf' }),
  document('witsoutcomes', 'World Bank', 2024, 'Trade Outcomes Indicators', 'World Integrated Trade Solution (WITS), Online Help', { url: 'https://wits.worldbank.org/WITS/WITS/TradeIndicatorsHelp/TradeOutcomes_Help.htm' }),
  article('carrere2005', ['Carrère C.', 'Schiff M.'], 2005, 'On the Geography of Trade: Distance is Alive and Well', 'Revue économique', '56', '6', '1249–1274', { url: 'https://econpapers.repec.org/RePEc:cai:recosp:reco_566_1249' }),
  article('novy2013', ['Novy D.'], 2013, 'Gravity Redux: Measuring International Trade Costs with Panel Data', 'Economic Inquiry', '51', '1', '101–121', { doi: '10.1111/j.1465-7295.2011.00439.x' }),
  document('unctadtot', 'UNCTAD', 2022, 'Fact sheet #4: Trade indicators', 'UNCTAD Handbook of Statistics 2022', { url: 'https://unctad.org/system/files/official-document/tdstat47_FS04_en.pdf' }),
  document('wdi', 'World Bank', 2026, 'World Development Indicators', 'Washington, DC: World Bank', { url: 'https://databank.worldbank.org/source/world-development-indicators' }),

  // ---------- Группировки товаров ----------
  article('lall2000', ['Lall S.'], 2000, 'The Technological Structure and Performance of Developing Country Manufactured Exports, 1985–98', 'Oxford Development Studies', '28', '3', '337–369', { doi: '10.1080/713688318' }),
  document('unctadlall', 'UNCTAD', 2024, 'Classification of SITC Rev. 3 products by technological categories (Lall)', 'UNCTADstat, Classifications', { url: 'https://unctadstat.unctad.org/EN/Classifications/DimSitcRev3Products_Ldc_Hierarchy.pdf' }),
  document('commodity2025', 'UNCTAD', 2025, 'The State of Commodity Dependence 2025', 'UNCTAD/DITC/COM/2025/3, Geneva', { url: 'https://unctad.org/publication/state-commodity-dependence-2025' }),
  document('bec2002', 'United Nations Statistics Division', 2002, 'Classification by Broad Economic Categories, Rev. 4', 'Statistical Papers, Series M, No. 53, Rev. 4, New York', { url: 'https://unstats.un.org/unsd/publication/SeriesM/SeriesM_53rev4c.pdf' }),

  // ---------- Внутриотраслевая торговля ----------
  book('grubel1975', ['Grubel H.G.', 'Lloyd P.J.'], 1975, 'Intra-Industry Trade: The Theory and Measurement of International Trade in Differentiated Products', 'London', 'Macmillan'),
  article('brulhart1994', ['Brülhart M.'], 1994, 'Marginal intra-industry trade: Measurement and relevance for the pattern of industrial adjustment', 'Weltwirtschaftliches Archiv', '130', '3', '600–613', { doi: '10.1007/BF02707615' }),
  article('greenaway1995', ['Greenaway D.', 'Hine R.', 'Milner C.'], 1995, 'Vertical and Horizontal Intra-Industry Trade: A Cross Industry Analysis for the United Kingdom', 'The Economic Journal', '105', '433', '1505–1518', { doi: '10.2307/2235113' }),
  article('greenaway1994', ['Greenaway D.', 'Hine R.', 'Milner C.'], 1994, 'Country-specific factors and the pattern of horizontal and vertical intra-industry trade in the UK', 'Weltwirtschaftliches Archiv', '130', '1', '77–100', { doi: '10.1007/BF02706010' }),
  article('fontagne2006', ['Fontagné L.', 'Freudenberg M.', 'Gaulier G.'], 2006, 'A Systematic Decomposition of World Trade into Horizontal and Vertical IIT', 'Review of World Economics', '142', '3', '459–475', { doi: '10.1007/s10290-006-0076-6' }),

  // ---------- Цены и количество ----------
  book('xpi2009', ['IMF', 'ILO', 'OECD', 'UNECE', 'World Bank'], 2009, 'Export and Import Price Index Manual: Theory and Practice', 'Washington, DC', 'International Monetary Fund', { doi: '10.5089/9781589067806.069' }),
  article('silver2009', ['Silver M.'], 2009, 'Do Unit Value Export, Import, and Terms-of-Trade Indices Misrepresent Price Indices?', 'IMF Staff Papers', '56', '2', '297–322', { url: 'https://ideas.repec.org/a/pal/imfstp/v56y2009i2p297-322.html' }),
  article('ang2005', ['Ang B.W.'], 2005, 'The LMDI approach to decomposition analysis: a practical guide', 'Energy Policy', '33', '7', '867–871', { doi: '10.1016/j.enpol.2003.10.010' }),

  // ---------- Сложность экономики, динамика, сети ----------
  article('hidalgo2007', ['Hidalgo C.A.', 'Klinger B.', 'Barabási A.-L.', 'Hausmann R.'], 2007, 'The Product Space Conditions the Development of Nations', 'Science', '317', '5837', '482–487', { doi: '10.1126/science.1144581' }),
  article('hidalgo2009', ['Hidalgo C.A.', 'Hausmann R.'], 2009, 'The building blocks of economic complexity', 'Proceedings of the National Academy of Sciences', '106', '26', '10570–10575', { doi: '10.1073/pnas.0900943106' }),
  book('hausmann2014', ['Hausmann R.', 'Hidalgo C.A.', 'Bustos S.', 'Coscia M.', 'Simoes A.', 'Yildirim M.A.'], 2014, 'The Atlas of Economic Complexity: Mapping Paths to Prosperity', 'Cambridge, MA', 'MIT Press', { doi: '10.7551/mitpress/9647.001.0001' }),
  article('hausmann2007', ['Hausmann R.', 'Hwang J.', 'Rodrik D.'], 2007, 'What you export matters', 'Journal of Economic Growth', '12', '1', '1–25', { doi: '10.1007/s10887-006-9009-4' }),
  book('leamer1970', ['Leamer E.E.', 'Stern R.M.'], 1970, 'Quantitative International Economics', 'Boston', 'Allyn and Bacon'),
  article('richardson1971', ['Richardson J.D.'], 1971, 'Constant-market-shares analysis of export growth', 'Journal of International Economics', '1', '2', '227–239', { doi: '10.1016/0022-1996(71)90058-4' }),
  article('ahmadi2006', ['Ahmadi-Esfahani F.Z.'], 2006, 'Constant market shares analysis: uses, limitations and prospects', 'Australian Journal of Agricultural and Resource Economics', '50', '4', '510–526', { url: 'https://ageconsearch.umn.edu/record/116983/files/j.1467-8489.2006.00364.x.pdf' }),
  article('debenedictis2011', ['De Benedictis L.', 'Tajoli L.'], 2011, 'The World Trade Network', 'The World Economy', '34', '8', '1417–1454', { doi: '10.1111/j.1467-9701.2011.01360.x' }),
  article('brin1998', ['Brin S.', 'Page L.'], 1998, 'The anatomy of a large-scale hypertextual Web search engine', 'Computer Networks and ISDN Systems', '30', '1–7', '107–117', { url: 'https://research.google/pubs/the-anatomy-of-a-large-scale-hypertextual-web-search-engine/' }),
  article('bonacich1972', ['Bonacich P.'], 1972, 'Factoring and weighting approaches to status scores and clique identification', 'The Journal of Mathematical Sociology', '2', '1', '113–120', { doi: '10.1080/0022250X.1972.9989806' }),
  article('besedes2006', ['Besedeš T.', 'Prusa T.J.'], 2006, 'Ins, outs, and the duration of trade', 'Canadian Journal of Economics', '39', '1', '266–295', { doi: '10.1111/j.0008-4085.2006.00347.x' }),
  article('kaplan1958', ['Kaplan E.L.', 'Meier P.'], 1958, 'Nonparametric Estimation from Incomplete Observations', 'Journal of the American Statistical Association', '53', '282', '457–481', { doi: '10.2307/2281868' }),
  article('hess2012', ['Hess W.', 'Persson M.'], 2012, 'The duration of trade revisited: Continuous-time versus discrete-time hazards', 'Empirical Economics', '43', '3', '1083–1107', { doi: '10.1007/s00181-011-0518-4' }),

  // ---------- Зависимость от поставщиков, реэкспорт ----------
  document('ec2021', 'European Commission', 2021, 'Strategic dependencies and capacities', 'Commission Staff Working Document SWD(2021) 352 final, Brussels, 5 May 2021', { url: 'https://www.parlament.gv.at/dokument/XXVII/EU/60419/imfname_11064800.pdf' }),
  paper('jaravel2021', ['Jaravel X.', 'Méjean I.'], 2021, 'A Data-Driven Resilience Strategy in a Globalized World', 'Conseil d’analyse économique', 'Les notes du CAE, No. 64', { url: 'https://cae-eco.fr/static/pdf/cae-note064-en.pdf' }),
  paper('vicard2023', ['Vicard V.', 'Wibaux P.'], 2023, 'EU Strategic Dependencies: A Long View', 'CEPII', 'Policy Brief 2023-41', { url: 'https://www.cepii.fr/PDF_PUB/pb/2023/pb2023-41.pdf' }),
  paper('chupilkin2025', ['Chupilkin M.', 'Javorcik B.', 'Plekhanov A.'], 2025, 'The Eurasian Roundabout: Trade Flows into Russia through the Caucasus and Central Asia', 'CEPR', 'Discussion Paper No. 20097', { url: 'https://ideas.repec.org/p/cpr/ceprdp/20097.html' }),
  article('feenstra2004', ['Feenstra R.C.', 'Hanson G.H.'], 2004, 'Intermediaries in Entrepôt Trade: Hong Kong Re-Exports of Chinese Goods', 'Journal of Economics & Management Strategy', '13', '1', '3–35', { doi: '10.1111/j.1430-9134.2004.00002.x' }),
  document('eec2018', 'Евразийская экономическая комиссия', 2018, 'Методология ведения статистики взаимной торговли товарами государств – членов Евразийского экономического союза', 'Решение Коллегии ЕЭК от 25 декабря 2018 г. № 210 (в редакции решения от 28 декабря 2021 г. № 185)', { url: 'https://eec.eaeunion.org/comission/department/dep_stat/union_stat/metadata/metodology/intra.php' }),

  // ---------- Пошлины ----------
  book('anderson2005', ['Anderson J.E.', 'Neary J.P.'], 2005, 'Measuring the Restrictiveness of International Trade Policy', 'Cambridge, MA', 'MIT Press', { url: 'https://ideas.repec.org/b/mtp/titles/0262012200.html' }),

  // ---------- Гравитация ----------
  article('anderson2003', ['Anderson J.E.', 'van Wincoop E.'], 2003, 'Gravity with Gravitas: A Solution to the Border Puzzle', 'American Economic Review', '93', '1', '170–192', { doi: '10.1257/000282803321455214' }),
  article('silva2006', ['Santos Silva J.M.C.', 'Tenreyro S.'], 2006, 'The Log of Gravity', 'Review of Economics and Statistics', '88', '4', '641–658', { doi: '10.1162/rest.88.4.641' }),
  article('baier2007', ['Baier S.L.', 'Bergstrand J.H.'], 2007, 'Do free trade agreements actually increase members’ international trade?', 'Journal of International Economics', '71', '1', '72–95', { doi: '10.1016/j.jinteco.2006.02.005' }),
  chapter('head2014', ['Head K.', 'Mayer T.'], 2014, 'Gravity Equations: Workhorse, Toolkit, and Cookbook', 'Handbook of International Economics, Vol. 4', ['Gopinath G.', 'Helpman E.', 'Rogoff K.'], 'Amsterdam', 'Elsevier', '131–195', { doi: '10.1016/B978-0-444-54314-1.00003-3' }),
  book('yotov2016', ['Yotov Y.V.', 'Piermartini R.', 'Monteiro J.-A.', 'Larch M.'], 2016, 'An Advanced Guide to Trade Policy Analysis: The Structural Gravity Model', 'Geneva', 'World Trade Organization and UNCTAD', { url: 'https://www.wto.org/english/res_e/publications_e/advancedguide2016_e.htm' }),
  article('correia2020', ['Correia S.', 'Guimarães P.', 'Zylkin T.'], 2020, 'Fast Poisson estimation with high-dimensional fixed effects', 'The Stata Journal', '20', '1', '95–115', { doi: '10.1177/1536867X20909691' }),

  // ---------- Ошибки оценок и проверки ----------
  article('newey1987', ['Newey W.K.', 'West K.D.'], 1987, 'A Simple, Positive Semi-Definite, Heteroskedasticity and Autocorrelation Consistent Covariance Matrix', 'Econometrica', '55', '3', '703–708', { doi: '10.2307/1913610' }),
  article('driscoll1998', ['Driscoll J.C.', 'Kraay A.C.'], 1998, 'Consistent Covariance Matrix Estimation with Spatially Dependent Panel Data', 'Review of Economics and Statistics', '80', '4', '549–560', { doi: '10.1162/003465398557825' }),
  article('cameron2011', ['Cameron A.C.', 'Gelbach J.B.', 'Miller D.L.'], 2011, 'Robust Inference With Multiway Clustering', 'Journal of Business & Economic Statistics', '29', '2', '238–249', { doi: '10.1198/jbes.2010.07136' }),
  article('hausman1978', ['Hausman J.A.'], 1978, 'Specification Tests in Econometrics', 'Econometrica', '46', '6', '1251–1271', { doi: '10.2307/1913827' }),
  article('swamy1972', ['Swamy P.A.V.B.', 'Arora S.S.'], 1972, 'The Exact Finite Sample Properties of the Estimators of Coefficients in the Error Components Regression Models', 'Econometrica', '40', '2', '261–275', { doi: '10.2307/1909405' }),
  article('mundlak1978', ['Mundlak Y.'], 1978, 'On the Pooling of Time Series and Cross Section Data', 'Econometrica', '46', '1', '69–85', { doi: '10.2307/1913646' }),
  book('wooldridge2010', ['Wooldridge J.M.'], 2010, 'Econometric Analysis of Cross Section and Panel Data, 2nd ed.', 'Cambridge, MA', 'MIT Press'),
  article('nickell1981', ['Nickell S.'], 1981, 'Biases in Dynamic Models with Fixed Effects', 'Econometrica', '49', '6', '1417–1426', { doi: '10.2307/1911408' }),
  article('arellano1991', ['Arellano M.', 'Bond S.'], 1991, 'Some Tests of Specification for Panel Data: Monte Carlo Evidence and an Application to Employment Equations', 'The Review of Economic Studies', '58', '2', '277–297', { doi: '10.2307/2297968' }),
  article('blundell1998', ['Blundell R.', 'Bond S.'], 1998, 'Initial conditions and moment restrictions in dynamic panel data models', 'Journal of Econometrics', '87', '1', '115–143', { doi: '10.1016/S0304-4076(98)00009-8' }),
  article('bond2002', ['Bond S.R.'], 2002, 'Dynamic panel data models: a guide to micro data methods and practice', 'Portuguese Economic Journal', '1', '2', '141–162', { doi: '10.1007/s10258-002-0009-9' }),
  article('windmeijer2005', ['Windmeijer F.'], 2005, 'A finite sample correction for the variance of linear efficient two-step GMM estimators', 'Journal of Econometrics', '126', '1', '25–51', { doi: '10.1016/j.jeconom.2004.02.005' }),
  article('roodman2009', ['Roodman D.'], 2009, 'How to do xtabond2: An introduction to difference and system GMM in Stata', 'The Stata Journal', '9', '1', '86–136', { url: 'https://ideas.repec.org/a/tsj/stataj/v9y2009i1p86-136.html' }),
  article('koenker1978', ['Koenker R.', 'Bassett G.'], 1978, 'Regression Quantiles', 'Econometrica', '46', '1', '33–50', { doi: '10.2307/1913643' }),
  article('koenker1982', ['Koenker R.', 'Bassett G.'], 1982, 'Robust Tests for Heteroscedasticity Based on Regression Quantiles', 'Econometrica', '50', '1', '43–61', { doi: '10.2307/1912528' }),
  article('koenker1999', ['Koenker R.', 'Machado J.A.F.'], 1999, 'Goodness of Fit and Related Inference Processes for Quantile Regression', 'Journal of the American Statistical Association', '94', '448', '1296–1310', { doi: '10.2307/2669943' }),
  article('parente2016', ['Parente P.M.D.C.', 'Santos Silva J.M.C.'], 2016, 'Quantile Regression with Clustered Data', 'Journal of Econometric Methods', '5', '1', '1–15', { doi: '10.1515/jem-2014-0011' }),
  article('staiger1997', ['Staiger D.', 'Stock J.H.'], 1997, 'Instrumental Variables Regression with Weak Instruments', 'Econometrica', '65', '3', '557–586', { doi: '10.2307/2171753' }),
  article('ramsey1969', ['Ramsey J.B.'], 1969, 'Tests for Specification Errors in Classical Linear Least-Squares Regression Analysis', 'Journal of the Royal Statistical Society: Series B', '31', '2', '350–371', { doi: '10.1111/j.2517-6161.1969.tb00796.x' }),
  article('andrews1993', ['Andrews D.W.K.'], 1993, 'Tests for Parameter Instability and Structural Change with Unknown Change Point', 'Econometrica', '61', '4', '821–856', { doi: '10.2307/2951764' }),
  article('estrella2003', ['Estrella A.'], 2003, 'Critical Values and P Values of Bessel Process Distributions: Computation and Application to Structural Break Tests', 'Econometric Theory', '19', '6', '1128–1143', { url: 'https://ideas.repec.org/a/cup/etheor/v19y2003i06p1128-1143_19.html' }),

  // ---------- Временные ряды ----------
  article('dickey1979', ['Dickey D.A.', 'Fuller W.A.'], 1979, 'Distribution of the Estimators for Autoregressive Time Series With a Unit Root', 'Journal of the American Statistical Association', '74', '366', '427–431', { doi: '10.1080/01621459.1979.10482531' }),
  article('mackinnon1994', ['MacKinnon J.G.'], 1994, 'Approximate Asymptotic Distribution Functions for Unit-Root and Cointegration Tests', 'Journal of Business & Economic Statistics', '12', '2', '167–176', { url: 'https://ideas.repec.org/a/bes/jnlbes/v12y1994i2p167-76.html' }),
  article('hobijn2004', ['Hobijn B.', 'Franses P.H.', 'Ooms M.'], 2004, 'Generalizations of the KPSS-test for stationarity', 'Statistica Neerlandica', '58', '4', '483–502', { url: 'https://repub.eur.nl/pub/13345' }),
  article('kpss1992', ['Kwiatkowski D.', 'Phillips P.C.B.', 'Schmidt P.', 'Shin Y.'], 1992, 'Testing the null hypothesis of stationarity against the alternative of a unit root', 'Journal of Econometrics', '54', '1–3', '159–178', { doi: '10.1016/0304-4076(92)90104-Y' }),
  article('engle1987', ['Engle R.F.', 'Granger C.W.J.'], 1987, 'Co-Integration and Error Correction: Representation, Estimation, and Testing', 'Econometrica', '55', '2', '251–276', { doi: '10.2307/1913236' }),
  article('johansen1991', ['Johansen S.'], 1991, 'Estimation and Hypothesis Testing of Cointegration Vectors in Gaussian Vector Autoregressive Models', 'Econometrica', '59', '6', '1551–1580', { doi: '10.2307/2938278' }),
  article('mackinnon1999', ['MacKinnon J.G.', 'Haug A.A.', 'Michelis L.'], 1999, 'Numerical distribution functions of likelihood ratio tests for cointegration', 'Journal of Applied Econometrics', '14', '5', '563–577', { url: 'https://yorku.ca/wp-content/uploads/sites/205/2020/10/96-07.pdf' }),
  article('pesaran2001', ['Pesaran M.H.', 'Shin Y.', 'Smith R.J.'], 2001, 'Bounds testing approaches to the analysis of level relationships', 'Journal of Applied Econometrics', '16', '3', '289–326', { doi: '10.1002/jae.616' }),
  article('granger1969', ['Granger C.W.J.'], 1969, 'Investigating Causal Relations by Econometric Models and Cross-spectral Methods', 'Econometrica', '37', '3', '424–438', { doi: '10.2307/1912791' }),
  article('sims1980', ['Sims C.A.'], 1980, 'Macroeconomics and Reality', 'Econometrica', '48', '1', '1–48', { doi: '10.2307/1912017' }),

  article('abadie2010', ['Abadie A.', 'Diamond A.', 'Hainmueller J.'], 2010, 'Synthetic Control Methods for Comparative Case Studies: Estimating the Effect of California’s Tobacco Control Program', 'Journal of the American Statistical Association', '105', '490', '493–505', { doi: '10.1198/jasa.2009.ap08746' }),
  article('abadie2021', ['Abadie A.'], 2021, 'Using Synthetic Controls: Feasibility, Data Requirements, and Methodological Aspects', 'Journal of Economic Literature', '59', '2', '391–425', { doi: '10.1257/jel.20191450' }),
  article('ferman2021', ['Ferman B.', 'Pinto C.'], 2021, 'Synthetic controls with imperfect pretreatment fit', 'Quantitative Economics', '12', '4', '1197–1221', { doi: '10.3982/QE1596' }),
  article('diebold1995', ['Diebold F.X.', 'Mariano R.S.'], 1995, 'Comparing Predictive Accuracy', 'Journal of Business & Economic Statistics', '13', '3', '253–263', { doi: '10.1080/07350015.1995.10524599' }),
  article('harvey1997', ['Harvey D.', 'Leybourne S.', 'Newbold P.'], 1997, 'Testing the equality of prediction mean squared errors', 'International Journal of Forecasting', '13', '2', '281–291', { doi: '10.1016/S0169-2070(96)00719-4' }),
  article('hyndman2006', ['Hyndman R.J.', 'Koehler A.B.'], 2006, 'Another look at measures of forecast accuracy', 'International Journal of Forecasting', '22', '4', '679–688', { doi: '10.1016/j.ijforecast.2006.03.001' }),
  article('hyndman2008', ['Hyndman R.J.', 'Khandakar Y.'], 2008, 'Automatic Time Series Forecasting: The forecast Package for R', 'Journal of Statistical Software', '27', '3', '1–22', { doi: '10.18637/jss.v027.i03' }),
  article('toda1995', ['Toda H.Y.', 'Yamamoto T.'], 1995, 'Statistical inference in vector autoregressions with possibly integrated processes', 'Journal of Econometrics', '66', '1–2', '225–250', { doi: '10.1016/0304-4076(94)01616-8' }),
  article('pesaran1998', ['Pesaran H.H.', 'Shin Y.'], 1998, 'Generalized impulse response analysis in linear multivariate models', 'Economics Letters', '58', '1', '17–29', { doi: '10.1016/S0165-1765(97)00214-0' }),
  article('lind2010', ['Lind J.T.', 'Mehlum H.'], 2010, 'With or Without U? The Appropriate Test for a U-Shaped Relationship', 'Oxford Bulletin of Economics and Statistics', '72', '1', '109–118', { doi: '10.1111/j.1468-0084.2009.00569.x' }),
  article('bai2003', ['Bai J.', 'Perron P.'], 2003, 'Computation and analysis of multiple structural change models', 'Journal of Applied Econometrics', '18', '1', '1–22', { doi: '10.1002/jae.659' }),

  // ---------- Данные ----------
  document('wdi-tariff', 'World Bank', 2026, 'World Development Indicators: Tariff rate, applied and most favored nation, simple and weighted mean, all products', 'Based on WITS, UNCTAD TRAINS and WTO', { url: 'https://data.worldbank.org/indicator/TM.TAX.MRCH.WM.AR.ZS' }),
  paper('gaulier2010', ['Gaulier G.', 'Zignago S.'], 2010, 'BACI: International Trade Database at the Product-Level. The 1994–2007 Version', 'CEPII', 'Working Paper 2010-23', { url: 'https://www.cepii.fr/CEPII/en/publications/wp/abstract.asp?NoDoc=2726' }),
  paper('conte2022', ['Conte M.', 'Cotterlaz P.', 'Mayer T.'], 2022, 'The CEPII Gravity Database', 'CEPII', 'Working Paper 2022-05', { url: 'https://ideas.repec.org/p/cii/cepidt/2022-05.html' }),
  paper('marini2018', ['Marini M.', 'Dippelsman R.', 'Stanger M.'], 2018, 'New Estimates for Direction of Trade Statistics', 'International Monetary Fund', 'Working Paper WP/18/16', { url: 'https://www.imf.org/en/publications/wp/issues/2018/01/24/new-estimates-for-direction-of-trade-statistics-45582' }),
  document('unsd2019', 'United Nations Statistics Division', 2019, 'Guidelines on Analyzing and Reducing Bilateral Asymmetry', 'New York, 23 April 2019', { url: 'https://comtradeapi.un.org/files/v1/app/wiki/Guidelines_on_Analyzing_and_Reducing_Bilateral_Asymmetry-23_Apr_2019.pdf' }),
  document('imts2010', 'United Nations', 2011, 'International Merchandise Trade Statistics: Concepts and Definitions 2010', 'New York: United Nations, ST/ESA/STAT/SER.M/52/Rev.3', { url: 'https://unstats.un.org/unsd/trade/eg-imts/IMTS%202010%20(English).pdf' }),
  document('cbrsettle', 'Банк России', 2024, 'Комментарий к данным о валютной структуре расчётов за поставки товаров и услуг по внешнеторговым договорам', 'cbr.ru', { url: 'https://www.cbr.ru/statistics/macro_itm/external_sector/etg/comment_20210111/' }),
];

export const REFS: Record<RefId, Ref> = Object.fromEntries(LIST.map((r) => [r.id, r]));

/** Описание источника. Неизвестный код это опечатка в показателе, поэтому ошибка. */
export function ref(id: RefId): Ref {
  const r = REFS[id];
  if (!r) throw new Error(`В списке литературы нет записи ${id}`);
  return r;
}

export const refLink = (r: Ref) => (r.doi ? `https://doi.org/${r.doi}` : r.url);

/** «Hausmann, Hwang, Rodrik, 2007» или «Baier, Bergstrand и др., 2007» для ссылок в тексте */
export function refShort(id: RefId): string {
  const r = ref(id);
  const last = r.authors.split(', ').map((a) => a.replace(/(\s\p{Lu}[\p{L}.-]*\.)+$/u, ''));
  return `${last.length > 3 ? `${last[0]} и др.` : last.join(', ')}, ${r.year}`;
}

/** Строка для списка литературы */
export function refFull(id: RefId): string {
  const r = ref(id);
  const link = refLink(r);
  return `${r.authors}${r.authors.endsWith('.') ? '' : '.'} ${r.title}. ${r.where}. ${r.year}.${link ? ` ${link}` : ''}`;
}

import '@fontsource-variable/inter/opsz.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/ui.css';
import './styles/charts.css';
import './styles/pages.css';
import './styles/build.css';
import './styles/poster.css';
import { choose, load } from './i18n/load';

// Сначала язык и словарь, потом сайт: названия и подписи собираются один раз, при загрузке кода
await load(choose());
await import('./start');

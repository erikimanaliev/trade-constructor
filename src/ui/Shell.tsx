import { useRef, useState } from 'react';
import { change } from '@/i18n/load';
import { lang } from '@/i18n/t';
import { russianHash } from '@/pages/build/address';
import { AUTHOR, REPO, SITE } from '@/config';
import { Icon, Logo } from './icons';
import { Panel } from './Panel';
import type { Page } from './router';

const LINKS: { page: Page; href: string; label: string }[] = [
  { page: 'm', href: '#/m', label: 'Показатели' },
  { page: 'data', href: '#/data', label: 'Данные' },
  { page: 'check', href: '#/check', label: 'Сверка' },
  { page: 'about', href: '#/about', label: 'О проекте' },
];

/** Две кнопки, а не список: языков два. Расчёт остаётся в адресе, поэтому после смены языка открывается он же. */
function Langs() {
  return (
    <span className="langs" role="group" aria-label="Язык сайта">
      {(['ru', 'en'] as const).map((l) => (
        <button key={l} type="button" lang={l} aria-pressed={lang() === l} onClick={() => lang() !== l && change(l, l === 'ru' ? russianHash(location.hash) : undefined)}>
          {l.toUpperCase()}
        </button>
      ))}
    </span>
  );
}

export function Header({ page }: { page: Page }) {
  const menu = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <header className="head">
      <div className="wrap head-in">
        <a className="brand" href="#/" aria-label={`${SITE}: на главную`}>
          <Logo />
          <span>{SITE}</span>
        </a>
        <nav className="nav" aria-label="Разделы сайта">
          {LINKS.map((l) => (
            <a key={l.page} href={l.href} aria-current={l.page === page ? 'page' : undefined}>
              {l.label}
            </a>
          ))}
        </nav>
        <Langs />
        {page !== 'k' && page !== 'start' && (
          <a className="btn btn-line btn-small head-go" href="#/k">
            Открыть конструктор
          </a>
        )}
        <button ref={menu} type="button" className="round head-menu" aria-label="Меню" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="menu" size={24} />
        </button>
        <Panel open={open} onClose={() => setOpen(false)} anchor={menu} title="Разделы" width={260} align="end">
          <nav className="menu" aria-label="Разделы сайта">
            {[{ page: 'k' as Page, href: '#/k', label: 'Конструктор' }, ...LINKS].map((l) => (
              <a key={l.page} href={l.href} aria-current={l.page === page ? 'page' : undefined} onClick={() => setOpen(false)}>
                {l.label}
              </a>
            ))}
          </nav>
        </Panel>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap foot-in">
        <p>
          Данные: CEPII, UN Comtrade, Всемирный банк, Банк России, EIA. <a href="#/data">Версии и условия</a>
        </p>
        <p>
          Автор <a href="#/about">{AUTHOR}</a>. Код открыт на{' '}
          <a href={REPO} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </p>
      </div>
    </footer>
  );
}

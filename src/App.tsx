import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { SITE } from './config';
import { About } from './pages/About';
import { Build } from './pages/Build';
import { Check } from './pages/Check';
import { Methods } from './pages/Methods';
import { Sources } from './pages/Sources';
import { Start } from './pages/Start';
import { useRoute, type Page } from './ui/router';
import { Footer, Header } from './ui/Shell';

const TITLES: Partial<Record<Page, string>> = { data: 'Данные', check: 'Сверка', about: 'О проекте' };

export function App() {
  const { page, rest } = useRoute();
  useEffect(() => {
    if (page === 'start') document.title = SITE;
    else if (TITLES[page]) document.title = `${TITLES[page]} | ${SITE}`;
  }, [page]);
  return (
    <>
      <Header page={page} />
      <Guard key={page}>
        {page === 'start' && <Start />}
        {page === 'k' && <Build rest={rest} />}
        {page === 'm' && <Methods id={rest} />}
        {page === 'data' && <Sources />}
        {page === 'check' && <Check />}
        {page === 'about' && <About />}
      </Guard>
      <Footer />
    </>
  );
}

/** Ошибка в одном разделе не гасит весь сайт. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(e: Error, info: ErrorInfo) {
    console.error(e, info.componentStack);
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="wrap page">
        <h1>Страница сломалась</h1>
        <p className="lead">Это ошибка сайта, ваши настройки сохранились в адресе. Обновите страницу или вернитесь на главную.</p>
        <p>
          <button type="button" className="btn btn-main" onClick={() => location.reload()}>
            Обновить
          </button>
        </p>
      </main>
    );
  }
}

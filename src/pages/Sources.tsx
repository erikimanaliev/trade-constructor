import { date as day, period } from '@/engine/format';
import type { SourceId } from '@/engine/outcome';
import { CARDS } from '@/export/sources';
import { useSources, type SourceInfo } from '@/ui/data';
import { Icon } from '@/ui/icons';
import { Title } from '@/ui/motion';
import { records } from '@/ui/words';

const SETS: { id: SourceId; parts: { key: string; name?: string }[]; when: string }[] = [
  { id: 'baci', parts: [{ key: 'baci' }], when: 'CEPII выпускает новую версию раз в год, обычно в конце января. Проверяем 23 и 31 января, запасные проверки 5 и 15 февраля.' },
  { id: 'comtrade', parts: [{ key: 'comtrade' }], when: 'Страны присылают месяцы с разной задержкой. Проверяем дважды в месяц, 3 и 24 числа.' },
  { id: 'wb', parts: [{ key: 'wb' }], when: 'Всемирный банк обновляет показатели несколько раз в год. Проверяем после каждого выпуска и ещё раз примерно через неделю.' },
  {
    id: 'cbr',
    parts: [
      { key: 'cbr-trade', name: 'Экспорт и импорт' },
      { key: 'cbr-settlement', name: 'Валюта расчётов' },
      { key: 'cbr-rates', name: 'Курсы и ключевая ставка' },
    ],
    when: 'Торговля и валюта расчётов по календарю публикаций Банка России, с запасной проверкой через четыре дня. Курсы в начале каждого месяца.',
  },
  { id: 'gravity', parts: [{ key: 'gravity' }], when: 'Последний выпуск CEPII сделал в 2022 году. Проверяем раз в год, 20 января, запасная проверка 20 февраля.' },
  { id: 'brent', parts: [{ key: 'brent' }], when: 'Средняя цена за месяц появляется в начале следующего. Проверяем 10 и 17 числа.' },
];

const span = (s: SourceInfo) => [...new Set(s.period.map((p) => period(p)))].join('–');

export function Sources() {
  const sources = useSources();
  return (
    <main className="wrap page">
      <Title>Данные</Title>
      <p className="lead">Все числа взяты из открытых официальных наборов. Сайт хранит у себя сжатую копию, поэтому расчёт идёт в вашем браузере и не зависит от того, работает ли сейчас источник.</p>
      <div className="sets-list">
        {SETS.map((x) => {
          const c = CARDS[x.id];
          return (
            <section key={x.id} className="data-set">
              <div>
                <h2>{c.name}</h2>
                <p>{c.what}</p>
                <p className="muted">{c.licence}</p>
                <p>
                  <a href={c.url} target="_blank" rel="noreferrer">
                    Страница источника
                    <Icon name="out" size={14} />
                  </a>
                </p>
              </div>
              <div>
                {x.parts.map((p) => {
                  const s = sources?.[p.key];
                  return (
                    <dl key={p.key} className="passport">
                      {p.name && <dt className="passport-name">{p.name}</dt>}
                      {s && (
                        <>
                          <div>
                            <dt>Период</dt>
                            <dd>{span(s)}</dd>
                          </div>
                          {s.version && (
                            <div>
                              <dt>Версия</dt>
                              <dd>{s.version}</dd>
                            </div>
                          )}
                          {s.released && (
                            <div>
                              <dt>Источник обновил</dt>
                              <dd>{day(s.released)}</dd>
                            </div>
                          )}
                          <div>
                            <dt>Мы проверили</dt>
                            <dd>{day(s.checked)}</dd>
                          </div>
                          {s.next && (
                            <div>
                              <dt>Следующая проверка</dt>
                              <dd>{day(s.next)}</dd>
                            </div>
                          )}
                          <div>
                            <dt>Записей</dt>
                            <dd>{records(s.records)}</dd>
                          </div>
                        </>
                      )}
                    </dl>
                  );
                })}
                <p className="hint">{x.when}</p>
              </div>
            </section>
          );
        })}
      </div>

      <section className="prose">
        <h2>Что важно знать про эти данные</h2>
        <h3>Россия с 2022 года</h3>
        <p>Россия и Беларусь перестали передавать торговую статистику в ООН, поэтому их торговля в BACI с 2022 года собрана по отчётам партнёров. На графиках такие годы закрашены и подписаны. Торговля России с Беларусью за эти годы не видна совсем: обе страны молчат, и это пропуск, а не ноль.</p>
        <h3>Почему числа расходятся с официальными</h3>
        <p>Экспортёр считает цену без доставки, импортёр с доставкой, а товар, который едет через третью страну, каждый записывает по-своему. BACI сводит две версии к одной, поэтому его числа не равны ни одной из них. Насколько расходятся стороны, показывает расчёт «Две стороны».</p>
        <h3>Коды товаров</h3>
        <p>Если расчёт начинается с 2012 года или позже, сайт берёт BACI в кодах HS 2012 года. Первые шесть знаков совпадают с ТН ВЭД, но новые товары, у которых код появился позже, могли попасть в соседнюю группу.</p>
        <p>Если первый год раньше 2012, весь расчёт идёт по длинному ряду: это тот же BACI с 1995 года, но в кодах HS 1992 года. Два ряда не склеиваются, потому что числа за одни и те же годы в них немного разные. В девяностые и двухтысячные отчитывались не все страны, об этом сайт пишет рядом с результатом.</p>
        <h3>Сколько записей Comtrade лежит на сайте</h3>
        <p>ООН разрешает свободно публиковать меньше 100 тысяч исходных записей. Сейчас их {sources?.comtrade ? records(sources.comtrade.records) : 'меньше'}, загрузчик следит за этим пределом сам.</p>
        <h3>Если источник сломался</h3>
        <p>Новый набор проходит проверки: сколько строк, какие страны и годы, не изменились ли прошлые суммы. Если что-то не сходится, сайт остаётся на прежней версии, а дата «Мы проверили» показывает, когда была последняя попытка.</p>
      </section>
    </main>
  );
}

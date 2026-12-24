import { AUTHOR, AUTHOR_CITE, EMAIL, REPO, SITE, TELEGRAM } from '@/config';
import { INDICATORS } from '@/engine/catalog';
import { Title } from '@/ui/motion';

const mail = `mailto:${EMAIL}?subject=${encodeURIComponent('Расчёт по внешней торговле')}&body=${encodeURIComponent('Здравствуйте!\n\nМне нужен такой расчёт: \n\nСсылка на похожий расчёт в конструкторе, если есть: \n')}`;

export function About() {
  return (
    <main className="wrap page">
      <Title>О проекте</Title>
      <div className="prose">
        <p className="lead">Конструктор помогает посчитать показатель или модель внешней торговли без кода и сразу видеть, из каких чисел получился ответ. Он бесплатный и сделан в первую очередь для студентов и исследователей.</p>
        <section className="author" aria-labelledby="author">
          <h2 id="author">{AUTHOR}</h2>
          <p>Автор конструктора</p>
          <dl>
            <div>
              <dt>Почта</dt>
              <dd>
                <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
              </dd>
            </div>
            {TELEGRAM && (
              <div>
                <dt>Telegram</dt>
                <dd>
                  <a href={`https://t.me/${TELEGRAM}`} target="_blank" rel="noreferrer">
                    @{TELEGRAM}
                  </a>
                </dd>
              </div>
            )}
          </dl>
          <div className="author-ask">
            <p>
              <b>Нужен похожий расчёт?</b> Расскажите, что хотите посчитать.
            </p>
            <a className="btn btn-line" href={mail}>
              Написать
            </a>
          </div>
        </section>
        <h2>Как устроены расчёты</h2>
        <p>
          Показателей в каталоге {INDICATORS.length}, у каждого есть формула из литературы, условия применения и ссылки на статьи. Данные загружаются маленькими частями, а считает всё ваш браузер. Нажмите на любое число, и увидите формулу с настоящими значениями. В выгрузке Excel формулы живые, их можно проверить вручную.
        </p>
        <p>
          Модели и статистика сверены с независимым расчётом на Python, итоги торговли с данными Банка России и Comtrade. Результаты лежат на странице <a href="#/check">Сверка</a>, описания формул на странице <a href="#/m">Показатели</a>, версии наборов на странице <a href="#/data">Данные</a>.
        </p>
        <h2>Чего конструктор не делает</h2>
        <p>Он не доказывает причины. Если два потока растут вместе, это повод разбираться дальше, а не вывод. Под каждым ответом есть предупреждения: где мало наблюдений, где пропуски и где вывод из расчёта не следует.</p>
        <h2>Как сослаться</h2>
        <p>
          Ссылайтесь на первоисточник данных и на сам расчёт. Готовые записи по ГОСТ есть в выгрузке Word и BibTeX. Коротко: {AUTHOR_CITE} {SITE} [Электронный ресурс]. URL: {location.href.split('#')[0]}
        </p>
        <h2>Код</h2>
        <p>
          Весь код открыт:{' '}
          <a href={REPO} target="_blank" rel="noreferrer">
            репозиторий на GitHub
          </a>
          . Если нашли ошибку, напишите на почту и приложите ссылку на расчёт.
        </p>
      </div>
    </main>
  );
}

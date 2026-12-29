import { useT } from '../hooks';

const PACKAGES = ['jewel', 'cases', 'sleeves', 'digipaks', 'labels'];
const FEATURES = ['local', 'offline', 'preview', 'upscaling', 'albums'];
const QUESTIONS = ['free', 'paper', 'size'];

/** What the app is, for new visitors and search engines. index.html says the same to pages read without JavaScript. */
export function About() {
  const t = useT();
  const heading = 'mb-2 text-base font-semibold text-ink';
  const list = 'list-disc space-y-1 pl-5';
  return (
    <section className="mt-10 border-t border-line pt-8 text-sm leading-relaxed text-muted" data-testid="about">
      <p className="mb-8 max-w-3xl">{t('about.intro')}</p>
      <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
        <div>
          <h2 className={heading}>{t('about.packagesTitle')}</h2>
          <ul className={list}>{PACKAGES.map((k) => <li key={k}>{t(`about.packages.${k}`)}</li>)}</ul>
        </div>
        <div>
          <h2 className={heading}>{t('about.featuresTitle')}</h2>
          <ul className={list}>{FEATURES.map((k) => <li key={k}>{t(`about.features.${k}`)}</li>)}</ul>
        </div>
      </div>
      <h2 className={`${heading} mt-8`}>{t('about.questionsTitle')}</h2>
      <div className="grid gap-x-10 gap-y-5 md:grid-cols-3">
        {QUESTIONS.map((k) => (
          <div key={k}>
            <h3 className="mb-1 font-medium text-ink">{t(`about.questions.${k}`)}</h3>
            <p>{t(`about.answers.${k}`)}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

import { useTranslation } from 'react-i18next';
import { setLang, getLang, type Lang } from '../../i18n';

export function LangSwitcher({ light }: { light?: boolean }) {
  const { i18n } = useTranslation();
  const current: Lang = getLang();
  const options: { code: Lang; label: string }[] = [
    { code: 'fr', label: 'FR' },
    { code: 'en', label: 'EN' },
  ];
  return (
    <div
      className={`flex items-center gap-0.5 rounded-full border p-0.5 text-xs font-bold ${
        light ? 'border-white/15 bg-white/5' : 'border-ink/10 bg-sand-100/70'
      }`}
      role="group"
      aria-label="Langue / Language"
    >
      {options.map((o) => {
        const active = current === o.code || i18n.language.startsWith(o.code);
        return (
          <button
            key={o.code}
            type="button"
            onClick={() => setLang(o.code)}
            className={`rounded-full px-2.5 py-1 transition ${
              active
                ? 'bg-forest-800 text-sand-50 shadow-card'
                : light
                  ? 'text-sand-200/70 hover:text-sand-50'
                  : 'text-ink/50 hover:text-forest-900'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

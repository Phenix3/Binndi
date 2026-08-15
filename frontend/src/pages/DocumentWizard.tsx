import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, Coins, Globe2, Loader2, PenLine, Sparkles, Search, UserCircle2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { trDb, trDbCat, trDbDesc, trDbOpt } from '../lib/trDb';
import type { Country, DocumentType, Region } from '../lib/types';

type Step = 1 | 2 | 3;

// Champs « distinctifs » utilisés pour suggérer un nom de document, par type de document.
const NAME_HINT_FIELDS: Record<string, string[]> = {
  'lettre-de-motivation': ['entreprise', 'poste'],
  'demande-emploi': ['entreprise', 'domaine'],
  'demande-conge': ['type_conge', 'employeur', 'date_debut'],
  'demande-bourse': ['formation', 'universite'],
  'demande-attestation': ['employeur', 'usage_attestation'],
  'lettre-demission': ['employeur', 'motif'],
  'demande-logement': ['organisme', 'type_logement'],
  'lettre-reclamation': ['destinataire', 'reference'],
  'demande-certificat-residence': ['autorite'],
  'lettre-recommandation': ['recommande'],
};

export default function DocumentWizard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { push } = useToast();
  const { user, refreshUser } = useAuth();

  const [docTypes, setDocTypes] = useState<DocumentType[] | null>(null);
  const [regions, setRegions] = useState<Region[] | null>(null);
  const [countries, setCountries] = useState<Country[] | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  const [step, setStep] = useState<Step>(1);
  const [category, setCategory] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [selectedType, setSelectedType] = useState<DocumentType | null>(null);
  const [region, setRegion] = useState('');
  const [country, setCountry] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [docName, setDocName] = useState('');
  const [docNameTouched, setDocNameTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showOptional, setShowOptional] = useState(false);

  const profile = user?.profile ?? {};

  useEffect(() => {
    Promise.all([
      api.get<{ document_types: DocumentType[] }>('/api/document-types'),
      api.get<{ regions: Region[] }>('/api/regions'),
      api.get<{ countries: Country[] }>('/api/countries'),
    ])
      .then(([dt, rg, ct]) => {
        setDocTypes(dt.document_types);
        setRegions(rg.regions);
        setCountries(ct.countries);
      })
      .finally(() => setLoadingCatalog(false));
  }, []);

  const categories = useMemo(() => (docTypes ? Array.from(new Set(docTypes.map((d) => d.category))) : []), [docTypes]);
  const filteredTypes = useMemo(() => {
    let list = docTypes ?? [];
    if (category !== 'all') list = list.filter((d) => d.category === category);
    if (query.trim()) list = list.filter((d) => (d.name + d.description).toLowerCase().includes(query.toLowerCase()));
    return list;
  }, [docTypes, category, query]);

  const regionCountries = useMemo(
    () => (region ? (countries ?? []).filter((c) => c.region === region) : countries ?? []),
    [countries, region]
  );

  const pickType = (t: DocumentType) => {
    setSelectedType(t);
    setValues({});
    setErrors({});
    setDocName('');
    setDocNameTouched(false);
    setStep(2);
  };

  const fillFromProfile = () => {
    if (!selectedType) return;
    setValues((prev) => {
      const next = { ...prev };
      for (const f of selectedType.fields) {
        if (next[f.name] !== undefined && next[f.name] !== '') continue;
        if (profile[f.name]) next[f.name] = profile[f.name];
        else if (f.default) next[f.name] = f.default;
      }
      return next;
    });
  };

  const canProceedToForm = selectedType !== null && country !== '';
  const maxCreditsCost = docTypes?.reduce((m, d) => Math.max(m, d.credits_cost), 0) ?? 0;

  // Suggestion de nom : type — information distinctive — pays.
  const suggestedDocName = useMemo(() => {
    if (!selectedType) return '';
    const parts = [trDb(selectedType.name)];
    for (const name of NAME_HINT_FIELDS[selectedType.slug] ?? []) {
      const field = selectedType.fields.find((f) => f.name === name);
      const raw = (values[name] ?? profile[name] ?? field?.default ?? '').toString().trim();
      if (!raw) continue;
      parts.push(
        field?.type === 'select' ? trDbOpt(field.options?.find((o) => o.value === raw)?.label ?? raw) : trDb(raw)
      );
      break;
    }
    if (country) parts.push(trDb(country));
    return parts.join(' — ');
  }, [selectedType, values, profile, country]);

  // Maintient le champ nom synchronisé avec la suggestion tant que l'utilisateur ne l'a pas modifié.
  useEffect(() => {
    if (!docNameTouched && step === 3) setDocName(suggestedDocName);
  }, [suggestedDocName, docNameTouched, step]);

  const requiredFields = selectedType?.fields.filter((f) => f.required) ?? [];
  const optionalFields = selectedType?.fields.filter((f) => !f.required) ?? [];
  const filledCount = selectedType
    ? selectedType.fields.filter((f) => (values[f.name] ?? '').trim().length > 0).length
    : 0;

  const createDraft = async () => {
    if (!selectedType) return;
    const errs: Record<string, string> = {};
    for (const f of requiredFields) {
      const v = (values[f.name] ?? '').trim();
      if (!v) errs[f.name] = t('wizard.requiredError');
    }
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      if (!showOptional) setShowOptional(true);
      return;
    }
    setSubmitting(true);
    try {
      const data = await api.post<{ document: { id: number } }>('/api/documents', {
        document_type_id: selectedType.id,
        country: country || null,
        region: region || null,
        data: values,
        name: docName.trim(),
      });
      push('info', t('wizard.draftCreated'));
      refreshUser();
      navigate(`/documents/${data.document.id}`);
    } catch (err) {
      push('error', t('wizard.createError'));
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingCatalog) {
    return <div className="grid min-h-[50vh] place-items-center"><Loader2 className="animate-spin text-forest-700" /></div>;
  }

  return (
    <div className="container-app max-w-6xl py-10">
      {/* Stepper */}
      <div className="mb-8 flex items-center gap-3">
        {[
          { n: 1 as Step, label: t('wizard.step1'), icon: PenLine },
          { n: 2 as Step, label: t('wizard.step2'), icon: Globe2 },
          { n: 3 as Step, label: t('wizard.step3'), icon: Sparkles },
        ].map((s, i) => (
          <React.Fragment key={s.n}>
            <div className={`flex items-center gap-2.5 ${step === s.n ? 'text-forest-900' : s.n < step ? 'text-forest-600' : 'text-ink/30'}`}>
              <span
                className={`grid h-9 w-9 place-items-center rounded-full text-sm font-bold transition ${
                  step === s.n ? 'bg-forest-800 text-sand-50' : s.n < step ? 'bg-forest-100 text-forest-700' : 'bg-sand-200 text-ink/40'
                }`}
              >
                {s.n < step ? '✓' : s.n}
              </span>
              <div className="hidden sm:block">
                <p className="text-xs text-ink/40">{t('wizard.stepLabel', { n: s.n })}</p>
                <p className="text-sm font-semibold">{s.label}</p>
              </div>
            </div>
            {i < 2 && <div className={`h-px flex-1 ${s.n < step ? 'bg-forest-600/30' : 'bg-ink/10'}`} />}
          </React.Fragment>
        ))}
      </div>

      <div className="mb-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-sm text-ink/55">
          <Coins size={16} className="text-gold-600" />
          {t('wizard.balance')} <strong className="text-forest-900">{Math.floor(user?.credits ?? 0)}</strong> {t('common.credits')}
          {maxCreditsCost > 0 && <span className="text-ink/35">· {t('wizard.upTo', { count: maxCreditsCost })}</span>}
        </div>
      </div>

      {step === 1 && (
        <div className="animate-fade-up">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full max-w-sm">
              <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30" />
              <input className="input pl-10" placeholder={t('wizard.searchType')} value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setCategory('all')} className={`rounded-full px-4 py-2 text-sm font-semibold transition ${category === 'all' ? 'bg-forest-800 text-sand-50' : 'bg-white text-ink/60 hover:text-forest-900'}`}>
                {t('common.all')}
              </button>
              {categories.map((c) => (
                <button key={c} onClick={() => setCategory(c)} className={`rounded-full px-4 py-2 text-sm font-semibold transition ${category === c ? 'bg-forest-800 text-sand-50' : 'bg-white text-ink/60 hover:text-forest-900'}`}>
                  {trDbCat(c)}
                </button>
              ))}
            </div>
          </div>

          {filteredTypes.length === 0 ? (
            <p className="mt-16 text-center text-ink/50">{t('wizard.noTypeMatch')}</p>
          ) : (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredTypes.map((dt) => (
                <button
                  key={dt.id}
                  onClick={() => pickType(dt)}
                  className="card group flex flex-col p-6 text-left transition-all hover:-translate-y-1 hover:border-forest-600/30 hover:shadow-lift"
                >
                  <div className="flex items-start justify-between">
                    <span className="grid h-12 w-12 place-items-center rounded-2xl bg-forest-100 text-2xl">{dt.icon}</span>
                    <span className="badge bg-gold-400/15 text-gold-600">{dt.credits_cost} {t('common.credits_short')}</span>
                  </div>
                  <h3 className="mt-4 font-display text-lg font-semibold text-forest-900">{trDb(dt.name)}</h3>
                  <p className="mt-1.5 line-clamp-2 flex-1 text-sm leading-relaxed text-ink/55">{trDbDesc(dt.name)}</p>
                  <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-clay-600 transition group-hover:gap-2">
                    {t('wizard.choose')} <ArrowRight size={15} />
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {step === 2 && selectedType && (
        <div className="animate-fade-up">
          <Button variant="ghost" size="sm" className="mb-5" onClick={() => setStep(1)}>
            <ArrowLeft size={15} /> {t('common.back')}
          </Button>
          <div className="card p-7">
            <div className="flex items-center gap-3">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-forest-100 text-2xl">{selectedType.icon}</span>
              <div>
                <h2 className="font-display text-2xl font-semibold text-forest-900">{trDb(selectedType.name)}</h2>
                <p className="text-sm text-ink/50">{trDbDesc(selectedType.name)}</p>
              </div>
            </div>

            <div className="mt-7">
              <label className="label">{t('wizard.region')}</label>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {(regions ?? []).map((r) => (
                  <button
                    key={r.code}
                    onClick={() => {
                      setRegion(r.code === region ? '' : r.code);
                      setCountry('');
                    }}
                    className={`rounded-xl border px-4 py-3 text-left transition ${region === r.code ? 'border-forest-600 bg-forest-50 ring-2 ring-forest-600/15' : 'border-ink/10 bg-white hover:border-forest-600/30'}`}
                  >
                    <p className="text-sm font-semibold text-forest-900">{trDb(r.name)}</p>
                    <p className="mt-0.5 line-clamp-1 text-xs text-ink/45">{r.description}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-6">
              <label className="label">{t('wizard.country')} {region && <span className="text-ink/35">{t('wizard.countryFiltered')}</span>}</label>
              <select className="input" value={country} onChange={(e) => setCountry(e.target.value)}>
                <option value="">{t('wizard.selectCountry')}</option>
                {regionCountries.map((c) => (
                  <option key={c.name} value={c.name}>
                    {trDb(c.name)} — {trDb(c.language)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between">
            <p className="text-sm text-ink/45">{t('wizard.countryHint')}</p>
            <Button variant="accent" disabled={!canProceedToForm} onClick={() => { setStep(3); fillFromProfile(); }}>
              {t('common.continue')} <ArrowRight size={16} />
            </Button>
          </div>
        </div>
      )}

      {step === 3 && selectedType && (
        <div className="animate-fade-up">
          <Button variant="ghost" size="sm" className="mb-5" onClick={() => setStep(2)}>
            <ArrowLeft size={15} /> {t('common.back')}
          </Button>
          <div className="card p-7">
            <div className="mb-5 flex flex-wrap items-center gap-3 border-b border-ink/5 pb-5">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-forest-100 text-2xl">{selectedType.icon}</span>
              <div>
                <h2 className="font-display text-2xl font-semibold text-forest-900">{trDb(selectedType.name)}</h2>
                <p className="text-sm text-ink/50">
                  {country || t('wizard.countryUnknown')} {region && <span>· {trDb(regions?.find((r) => r.code === region)?.name ?? '')}</span>}
                </p>
              </div>
              <span className="ml-auto badge bg-gold-400/15 text-gold-600">{t('wizard.costCredits', { count: selectedType.credits_cost })}</span>
            </div>

            {/* Progression */}
            <div className="mb-6 flex items-center gap-3">
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-sand-200">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-forest-700 to-clay-500 transition-all"
                  style={{ width: `${selectedType.fields.length ? Math.round((filledCount / selectedType.fields.length) * 100) : 0}%` }}
                />
              </div>
              <p className="shrink-0 text-xs font-medium text-ink/50">
                {t('wizard.fieldsProgress', { filled: filledCount, total: selectedType.fields.length })}
              </p>
            </div>

            <div className="mb-6">
              <label className="label" htmlFor="doc-name">{t('wizard.docName')}</label>
              <input
                id="doc-name"
                className="input"
                placeholder={t('wizard.docNamePlaceholder', { type: trDb(selectedType.name) })}
                maxLength={120}
                value={docName}
                onChange={(e) => {
                  setDocName(e.target.value);
                  setDocNameTouched(true);
                }}
              />
              <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink/40">
                <span>{t('wizard.docNameHint')}</span>
                {docNameTouched && suggestedDocName && docName.trim() !== suggestedDocName && (
                  <button
                    type="button"
                    onClick={() => {
                      setDocName(suggestedDocName);
                      setDocNameTouched(false);
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-clay-600 underline underline-offset-2 hover:text-clay-700"
                  >
                    <Sparkles size={12} /> {t('wizard.useSuggestion')}
                  </button>
                )}
              </p>
            </div>

            <div className="mb-6 flex items-start gap-3 rounded-2xl bg-forest-50 p-4 text-sm text-forest-900">
              <UserCircle2 size={18} className="mt-0.5 shrink-0 text-forest-700" />
              <div>
                <p className="font-semibold">{t('wizard.prefilledBanner')}</p>
                <p className="mt-0.5 text-forest-800/70">
                  {t('wizard.prefilledBannerText')}
                  <button onClick={() => navigate('/profile')} className="ml-1 font-semibold text-clay-600 underline underline-offset-2 hover:text-clay-700">
                    {t('wizard.manageProfile')}
                  </button>
                </p>
              </div>
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              {requiredFields.map((field) => (
                <div key={field.name} className={field.type === 'textarea' ? 'md:col-span-2' : ''}>
                  <Field
                    field={field}
                    value={values[field.name] ?? ''}
                    onChange={(v) => {
                      setValues((prev) => ({ ...prev, [field.name]: v }));
                      setErrors((prev) => ({ ...prev, [field.name]: '' }));
                    }}
                    error={errors[field.name]}
                    prefilled={profile[field.name] !== undefined && (values[field.name] ?? '') === profile[field.name]}
                  />
                </div>
              ))}
            </div>

            {optionalFields.length > 0 && (
              <div className="mt-7">
                <button
                  type="button"
                  onClick={() => setShowOptional((s) => !s)}
                  className="flex w-full items-center justify-between rounded-2xl border border-dashed border-ink/15 px-5 py-3.5 text-left transition hover:border-forest-600/40 hover:bg-forest-50/50"
                >
                  <span className="text-sm font-semibold text-forest-900">
                    {t('wizard.optionalTitle', { count: optionalFields.length })}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-ink/45">{t('wizard.optional')}</span>
                    {showOptional ? <ChevronUp size={16} className="text-forest-700" /> : <ChevronDown size={16} className="text-forest-700" />}
                  </span>
                </button>
                {showOptional && (
                  <div className="mt-4 grid gap-5 md:grid-cols-2 animate-fade-up">
                    {optionalFields.map((field) => (
                      <div key={field.name} className={field.type === 'textarea' ? 'md:col-span-2' : ''}>
                        <Field
                          field={field}
                          value={values[field.name] ?? ''}
                          onChange={(v) => {
                            setValues((prev) => ({ ...prev, [field.name]: v }));
                            setErrors((prev) => ({ ...prev, [field.name]: '' }));
                          }}
                          error={errors[field.name]}
                          prefilled={profile[field.name] !== undefined && (values[field.name] ?? '') === profile[field.name]}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-ink/5 pt-6">
              <p className="text-sm text-ink/45">
                {t('wizard.generationNote', { count: selectedType.credits_cost })}
              </p>
              <Button variant="accent" loading={submitting} onClick={createDraft}>
                <Sparkles size={16} />
                {t('wizard.createDraft')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

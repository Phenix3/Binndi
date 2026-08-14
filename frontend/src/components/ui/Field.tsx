import React from 'react';
import { AlertCircle, Info, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { trDbField, trDbOpt, trDbHelp, trDbPh } from '../../lib/trDb';
import type { FieldConfig } from '../../lib/types';

export function Field({
  field,
  value,
  onChange,
  error,
  prefilled,
}: {
  field: FieldConfig;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  prefilled?: boolean;
}) {
  const { t } = useTranslation();
  const id = `field-${field.name}`;
  const common = { id, className: `input ${error ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : ''}` };

  return (
    <div>
      <label htmlFor={id} className="label">
        {trDbField(field.label)}
        {field.required && <span className="ml-0.5 text-clay-500">*</span>}
        {prefilled && (
          <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-forest-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-forest-700">
            <Sparkles size={9} /> {t('field.prefilled')}
          </span>
        )}
      </label>
      {field.type === 'textarea' ? (
        <textarea
          {...common}
          rows={4}
          placeholder={trDbPh(field.placeholder)}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : field.type === 'select' ? (
        <select {...common} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t('common.select')}</option>
          {(field.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {trDbOpt(o.label)}
            </option>
          ))}
        </select>
      ) : (
        <input
          {...common}
          type={field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'}
          placeholder={trDbPh(field.placeholder)}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {field.help && (
        <p className="mt-1.5 flex items-start gap-1 text-xs text-ink/45">
          <Info size={13} className="mt-0.5 shrink-0" />
          {trDbHelp(field.help)}
        </p>
      )}
      {error && (
        <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-red-600">
          <AlertCircle size={13} />
          {error}
        </p>
      )}
    </div>
  );
}

export function FormInput({
  label,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <div>
      <label className="label" htmlFor={props.id}>
        {label}
      </label>
      <input {...props} className={`input ${props.className ?? ''}`} />
    </div>
  );
}

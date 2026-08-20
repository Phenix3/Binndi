import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Download,
  FileText,
  Loader2,
  PencilLine,
  RefreshCw,
  Sparkles,
  Coins,
  CheckCircle2,
  AlertTriangle,
  Clock3,
  Eye,
  Printer,
  Wand2,
  X,
  BadgeCheck,
  ShieldAlert,
  ChevronDown,
  PackageCheck,
  Archive,
  History,
  RotateCcw,
  CalendarClock,
  ClipboardCheck,
  Share2,
} from 'lucide-react';
import { api, downloadFile } from '../lib/api';
import { useToast } from '../components/ui/Toast';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Markdown } from '../components/Markdown';
import { trDb } from '../lib/trDb';
import type { ConformityCheck, ConformitySummary, Delivery, Document, DocumentType, DocumentVersion, RejectionReason } from '../lib/types';
import { REJECTION_REASONS, rejectionReasonKey } from '../lib/rejectionReasons';

export default function DocumentView() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { push } = useToast();

  const [doc, setDoc] = useState<Document | null>(null);
  const [docType, setDocType] = useState<DocumentType | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<'content' | 'form'>('content');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [trace, setTrace] = useState<{ agent: string; model: string }[]>([]);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [reworkOpen, setReworkOpen] = useState(false);
  const [reworkText, setReworkText] = useState('');
  const [reworking, setReworking] = useState(false);
  const [reworkError, setReworkError] = useState('');
  const [conformity, setConformity] = useState<ConformitySummary | null>(null);
  const [conformityChecks, setConformityChecks] = useState<ConformityCheck[] | null>(null);
  const [autofixApplied, setAutofixApplied] = useState(false);
  const [conformityOpen, setConformityOpen] = useState(false);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [delivering, setDelivering] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [daysUntilExpiry, setDaysUntilExpiry] = useState<number | null>(null);
  // Boucle d'acceptation (B4) : verdict post-livraison.
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [surveyDismissed, setSurveyDismissed] = useState(false);
  const [editingFeedback, setEditingFeedback] = useState(false);
  const [sendingFeedback, setSendingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  const [feedbackChoice, setFeedbackChoice] = useState<boolean | null>(null);
  const [feedbackReason, setFeedbackReason] = useState<RejectionReason | ''>('');
  const [feedbackDetails, setFeedbackDetails] = useState('');

  const load = useCallback(async () => {
    const data = await api.get<{
      document: Document;
      document_type: DocumentType | null;
      conformity: ConformitySummary | null;
      conformity_checks: ConformityCheck[] | null;
      days_until_expiry: number | null;
      delivery: Delivery | null;
    }>(`/api/documents/${id}`);
    setDoc(data.document);
    setDocType(data.document_type);
    setConformity(data.conformity ?? null);
    setConformityChecks(data.conformity_checks ?? null);
    setDaysUntilExpiry(data.days_until_expiry ?? null);
    setDelivery(data.delivery ?? null);
    if (data.document.data) {
      setValues(Object.fromEntries(Object.entries(data.document.data).map(([k, v]) => [k, String(v ?? '')])));
    }
    if (data.document.status === 'generated') setTab('content');
  }, [id]);

  useEffect(() => {
    load()
      .catch(() => push('error', t('docview.notFound')))
      .finally(() => setLoading(false));
  }, [load, push, t]);

  const generate = async () => {
    if (!doc) return;
    setGenerating(true);
    setTrace([]);
    setDoc((d) => (d ? { ...d, status: 'generating', error: null } : d));
    try {
      const data = await api.post<{
        document: Document;
        trace: { agent: string; model: string }[];
        conformity: ConformitySummary | null;
        conformity_autofix_applied?: boolean;
      }>(`/api/documents/${doc.id}/generate`);
      setDoc(data.document);
      setTrace(data.trace ?? []);
      setConformity(data.conformity ?? null);
      setAutofixApplied(data.conformity_autofix_applied ?? false);
      push('success', t('docview.generated'));
      setTab('content');
    } catch (err) {
      push('error', (err as Error).message);
      load();
    } finally {
      setGenerating(false);
    }
  };

  const saveName = async () => {
    if (!doc) return;
    const trimmed = nameDraft.trim();
    if (trimmed === doc.name) {
      setRenaming(false);
      return;
    }
    setSavingName(true);
    try {
      await api.patch(`/api/documents/${doc.id}`, { name: trimmed });
      setDoc((d) => (d ? { ...d, name: trimmed } : d));
      setRenaming(false);
      push('success', t('docview.nameSaved'));
    } catch {
      push('error', t('docview.nameSaveError'));
    } finally {
      setSavingName(false);
    }
  };

  const saveForm = async () => {
    if (!doc) return;
    try {
      await api.patch(`/api/documents/${doc.id}`, { data: values });
      push('success', t('docview.saved'));
      await load();
    } catch {
      push('error', t('docview.saveError'));
    }
  };

  const loadVersions = useCallback(async () => {
    if (!doc) return;
    try {
      const data = await api.get<{ versions: DocumentVersion[]; current_version: number }>(`/api/documents/${doc.id}/versions`);
      setVersions(data.versions ?? []);
    } catch {
      // silencieux : l'historique reste fermé
    }
  }, [doc]);

  const deliver = async () => {
    if (!doc) return;
    setDelivering(true);
    try {
      const data = await api.post<{ document: Document }>(`/api/documents/${doc.id}/deliver`);
      setDoc(data.document);
      push('success', t('docview.deliverSuccess'));
    } catch (err) {
      push('error', (err as Error).message);
      load();
    } finally {
      setDelivering(false);
    }
  };

  const archive = async () => {
    if (!doc) return;
    if (!window.confirm(t('docview.archiveConfirm'))) return;
    setArchiving(true);
    try {
      const data = await api.post<{ document: Document }>(`/api/documents/${doc.id}/archive`);
      setDoc(data.document);
      push('success', t('docview.archiveSuccess'));
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setArchiving(false);
    }
  };

  const restore = async (version: number) => {
    if (!doc) return;
    if (!window.confirm(t('docview.restoreConfirm', { version }))) return;
    setRestoring(version);
    try {
      const data = await api.post<{ document: Document }>(`/api/documents/${doc.id}/versions/${version}/restore`);
      setDoc(data.document);
      push('success', t('docview.restoreSuccess', { version }));
      setVersionsOpen(false);
      await load();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setRestoring(null);
    }
  };

  const submitFeedback = async () => {
    if (!doc || feedbackChoice === null) return;
    if (!feedbackChoice && !feedbackReason) {
      setFeedbackError(t('docview.acceptance.reasonRequired'));
      return;
    }
    setSendingFeedback(true);
    setFeedbackError('');
    try {
      const data = await api.post<{ delivery: Delivery }>(`/api/documents/${doc.id}/feedback`, {
        accepted: feedbackChoice,
        rejection_reason: feedbackChoice ? undefined : feedbackReason || undefined,
        details: feedbackDetails.trim() || undefined,
      });
      setDelivery(data.delivery);
      setEditingFeedback(false);
      setFeedbackChoice(null);
      setFeedbackReason('');
      setFeedbackDetails('');
      push('success', t('docview.acceptance.sent'));
    } catch (err) {
      setFeedbackError((err as Error).message);
    } finally {
      setSendingFeedback(false);
    }
  };

  const rework = async () => {
    if (!doc) return;
    const instruction = reworkText.trim();
    if (!instruction) {
      setReworkError(t('docview.modifyEmptyError'));
      return;
    }
    setReworking(true);
    setReworkError('');
    setDoc((d) => (d ? { ...d, status: 'generating', error: null } : d));
    try {
      const data = await api.post<{
        document: Document;
        trace: { agent: string; model: string }[];
        conformity: ConformitySummary | null;
        conformity_autofix_applied?: boolean;
      }>(`/api/documents/${doc.id}/rework`, { instruction });
      setDoc(data.document);
      setTrace(data.trace ?? []);
      setConformity(data.conformity ?? null);
      setAutofixApplied(data.conformity_autofix_applied ?? false);
      setReworkOpen(false);
      setReworkText('');
      push('success', t('docview.modifySuccess'));
      setTab('content');
    } catch (err) {
      // Refus hors périmètre ou échec : on affiche la raison et on recharge l'état réel.
      setReworkError((err as Error).message);
      load();
    } finally {
      setReworking(false);
    }
  };

  if (loading || !doc) {
    return <div className="grid min-h-[50vh] place-items-center"><Loader2 className="animate-spin text-forest-700" /></div>;
  }

  const isGenerated = doc.status === 'generated' && doc.content;
  const isGenerating = doc.status === 'generating' || generating || reworking;
  const canSurvey = (doc.status === 'delivered' || doc.status === 'renewed') && delivery !== null;
  const docLabel = doc.name || doc.title;

  // Partage WhatsApp : Web Share API (mobile) ou fallback wa.me (desktop).
  const shareWhatsApp = async () => {
    const text = `${docLabel}\n${doc.content?.slice(0, 500) ?? ''}`;
    const url = `${window.location.origin}/documents/${doc.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: docLabel, text, url });
      } catch {
        // annulé par l'utilisateur
      }
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, '_blank');
    }
  };

  const statusChip = {
    generated: { label: t('docview.statusGenerated'), cls: 'bg-forest-100 text-forest-700', icon: <CheckCircle2 size={14} /> },
    draft: { label: t('docview.statusDraft'), cls: 'bg-sand-200 text-ink/60', icon: <Clock3 size={14} /> },
    generating: { label: t('docview.statusGenerating'), cls: 'bg-gold-400/20 text-gold-600', icon: <Loader2 size={14} className="animate-spin" /> },
    delivered: { label: t('docview.statusDelivered'), cls: 'bg-sky-100 text-sky-700', icon: <PackageCheck size={14} /> },
    renewed: { label: t('docview.statusRenewed'), cls: 'bg-violet-100 text-violet-700', icon: <RefreshCw size={14} /> },
    archived: { label: t('docview.statusArchived'), cls: 'bg-ink/10 text-ink/55', icon: <Archive size={14} /> },
    error: { label: t('docview.statusError'), cls: 'bg-red-100 text-red-700', icon: <AlertTriangle size={14} /> },
  }[doc.status];

  const canDeliver = doc.status === 'generated' && doc.content;
  const canRenew = (doc.status === 'delivered' || doc.status === 'renewed') && doc.content;
  const canArchive = doc.status !== 'archived' && doc.status !== 'generating' && doc.status !== 'draft' && doc.status !== 'error';
  const expiryBadge =
    (doc.status === 'delivered' || doc.status === 'renewed') && daysUntilExpiry !== null
      ? daysUntilExpiry <= 0
        ? { label: t('docview.expired'), cls: 'bg-red-100 text-red-700' }
        : daysUntilExpiry <= 30
          ? { label: t('docview.expiresSoon', { days: daysUntilExpiry }), cls: 'bg-gold-400/20 text-gold-600' }
          : { label: t('docview.validUntil', { days: daysUntilExpiry }), cls: 'bg-sand-200 text-ink/55' }
      : null;

  return (
    <div className="container-app py-10">
      <button onClick={() => navigate('/documents')} className="print:hidden mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-ink/50 hover:text-forest-900">
        <ArrowLeft size={16} /> {t('docview.backToDocs')}
      </button>

      <div className="print:hidden flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-forest-100 text-2xl">{docType?.icon ?? '📄'}</span>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              {renaming ? (
                <input
                  autoFocus
                  className="input w-full max-w-md"
                  value={nameDraft}
                  maxLength={120}
                  disabled={savingName}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={saveName}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveName();
                    if (e.key === 'Escape') setRenaming(false);
                  }}
                />
              ) : (
                <h1 className="font-display text-2xl font-semibold text-forest-900">{docLabel}</h1>
              )}
              <button
                title={t('docview.rename')}
                className="rounded-lg p-1.5 text-ink/35 transition hover:bg-forest-100 hover:text-forest-700"
                onClick={() => {
                  setNameDraft(doc.name || doc.title);
                  setRenaming(true);
                }}
              >
                <PencilLine size={15} />
              </button>
              <span className={`badge ${statusChip.cls}`}>{statusChip.icon}{statusChip.label}</span>
              {expiryBadge && (
                <span className={`badge ${expiryBadge.cls}`}>
                  <CalendarClock size={14} />
                  {expiryBadge.label}
                </span>
              )}
              {conformity && isGenerated && (
                <ConformityBadge
                  conformity={conformity}
                  open={conformityOpen}
                  onToggle={() => setConformityOpen((o) => !o)}
                />
              )}
            </div>
            {conformity && conformity.status !== 'conform' && conformityOpen && conformityChecks && (
              <div className="mt-3 max-w-xl">
                <ul className="space-y-1.5">
                  {conformityChecks.filter((c) => !c.passed).map((c) => (
                    <li key={c.id} className="flex items-start gap-2 text-xs font-medium">
                      <AlertTriangle size={13} className={`mt-0.5 shrink-0 ${c.severity === 'error' ? 'text-red-500' : 'text-gold-600'}`} />
                      <span className={c.severity === 'error' ? 'text-red-600' : 'text-ink/60'}>{c.label}</span>
                    </li>
                  ))}
                </ul>
                {autofixApplied && (
                  <p className="mt-2 rounded-lg bg-forest-100 px-3 py-1.5 text-xs font-medium text-forest-800">
                    {t('docview.conformity.autofixBanner')}
                  </p>
                )}
              </div>
            )}
            {conformity && conformity.status === 'conform' && autofixApplied && conformityOpen && (
              <p className="mt-3 max-w-xl rounded-lg bg-forest-100 px-3 py-1.5 text-xs font-medium text-forest-800">
                {t('docview.conformity.autofixBanner')}
              </p>
            )}
            <p className="mt-1 text-sm text-ink/50">
              {docType?.name ? trDb(docType.name) : ''}
              {doc.country && <span className="mx-1.5 text-ink/30">·</span>}
              {doc.country && trDb(doc.country)}
              <span className="mx-1.5 text-ink/30">·</span>
              {t('docview.createdOn', { date: new Date(doc.created_at + 'Z').toLocaleDateString('fr-FR') })}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5">
          {isGenerated ? (
            <>
              <Button
                variant="soft"
                size="sm"
                onClick={() => {
                  setReworkOpen((o) => !o);
                  setReworkError('');
                }}
                disabled={isGenerating}
              >
                <Wand2 size={15} />
                {t('docview.modify')}
              </Button>
              <Button variant="soft" size="sm" onClick={generate} loading={isGenerating}>
                <RefreshCw size={15} />
                {t('docview.regenerate', { count: docType?.credits_cost ?? 0 })}
              </Button>
              {canDeliver && (
                <Button variant="soft" size="sm" onClick={deliver} loading={delivering}>
                  <PackageCheck size={15} />
                  {t('docview.deliver')}
                </Button>
              )}
              {canRenew && (
                <Button variant="soft" size="sm" onClick={generate} loading={isGenerating}>
                  <RefreshCw size={15} />
                  {t('docview.renew', { count: docType?.credits_cost ?? 0 })}
                </Button>
              )}
              {canArchive && (
                <Button variant="ghost" size="sm" onClick={archive} loading={archiving}>
                  <Archive size={15} />
                  {t('docview.archive')}
                </Button>
              )}
              {isGenerated && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setVersionsOpen((o) => !o);
                    if (!versionsOpen) loadVersions();
                  }}
                >
                  <History size={15} />
                  {t('docview.history')}
                </Button>
              )}
              <Button variant="accent" size="sm" onClick={() => window.print()}>
                <Printer size={15} />
                {t('docview.print')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => downloadFile(`/api/documents/${doc.id}/export?format=pdf`, `${docLabel}.pdf`)}
              >
                <Download size={15} />
                PDF
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => downloadFile(`/api/documents/${doc.id}/export?format=docx`, `${docLabel}.docx`)}
              >
                <Download size={15} />
                Word
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => downloadFile(`/api/documents/${doc.id}/export?format=html`, `${docLabel}.html`)}
              >
                <Download size={15} />
                HTML
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => downloadFile(`/api/documents/${doc.id}/export?format=markdown`, `${docLabel}.md`)}
              >
                <Download size={15} />
                Markdown
              </Button>
              <Button variant="ghost" size="sm" onClick={shareWhatsApp}>
                <Share2 size={15} />
                WhatsApp
              </Button>
            </>
          ) : (
            <Button variant="accent" onClick={generate} loading={isGenerating} disabled={isGenerating}>
              <Sparkles size={16} />
              {doc.status === 'error' ? t('docview.retryGeneration') : t('docview.generateByAi')}
              <span className="ml-1 opacity-80">({docType?.credits_cost ?? 0} {t('common.credits_short')})</span>
            </Button>
          )}
        </div>
      </div>

      {canSurvey && !surveyDismissed && (
        <div className="card print:hidden mt-5 p-5 animate-fade-up">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-100 text-sky-700">
                <ClipboardCheck size={18} />
              </span>
              <div>
                <h2 className="font-display text-base font-semibold text-forest-900">{t('docview.acceptance.title')}</h2>
                <p className="mt-0.5 text-sm text-ink/55">{t('docview.acceptance.subtitle')}</p>
              </div>
            </div>
            <button
              onClick={() => setSurveyDismissed(true)}
              className="rounded-lg p-1.5 text-ink/35 transition hover:bg-sand-200 hover:text-ink"
              title={t('common.cancel')}
            >
              <X size={16} />
            </button>
          </div>

          {delivery.accepted !== null && !editingFeedback ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {delivery.accepted ? (
                <span className="badge bg-forest-100 text-forest-700">
                  <CheckCircle2 size={14} /> {t('docview.acceptance.acceptedLabel')}
                </span>
              ) : (
                <span className="badge bg-red-100 text-red-700">
                  <AlertTriangle size={14} /> {t('docview.acceptance.rejectedLabel')}
                  {delivery.rejection_reason && (
                    <span className="opacity-70">· {t(rejectionReasonKey(delivery.rejection_reason))}</span>
                  )}
                </span>
              )}
              {delivery.details && <p className="text-xs text-ink/50">« {delivery.details} »</p>}
              <Button variant="ghost" size="sm" onClick={() => {
                setEditingFeedback(true);
                setFeedbackChoice(delivery.accepted);
                setFeedbackReason(delivery.rejection_reason ?? '');
                setFeedbackDetails(delivery.details ?? '');
              }}>
                {t('docview.acceptance.correct')}
              </Button>
            </div>
          ) : (
            <div className="mt-4">
              <div className="flex flex-wrap gap-2.5">
                <Button
                  variant={feedbackChoice === true ? 'primary' : 'soft'}
                  size="sm"
                  onClick={() => { setFeedbackChoice(true); setFeedbackReason(''); }}
                >
                  <CheckCircle2 size={15} /> {t('docview.acceptance.acceptedBtn')}
                </Button>
                <Button
                  variant={feedbackChoice === false ? 'danger' : 'soft'}
                  size="sm"
                  onClick={() => setFeedbackChoice(false)}
                >
                  <AlertTriangle size={15} /> {t('docview.acceptance.rejectedBtn')}
                </Button>
              </div>

              {feedbackChoice === false && (
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="rej-reason">{t('docview.acceptance.reasonLabel')}</label>
                    <select
                      id="rej-reason"
                      className="input"
                      value={feedbackReason}
                      onChange={(e) => setFeedbackReason(e.target.value as RejectionReason | '')}
                    >
                      <option value="">{t('docview.acceptance.reasonPlaceholder')}</option>
                      {REJECTION_REASONS.map((r) => (
                        <option key={r} value={r}>{t(rejectionReasonKey(r))}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor="rej-details">{t('docview.acceptance.detailsLabel')}</label>
                    <input
                      id="rej-details"
                      className="input"
                      maxLength={500}
                      placeholder={t('docview.acceptance.detailsPlaceholder')}
                      value={feedbackDetails}
                      onChange={(e) => setFeedbackDetails(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {feedbackError && (
                <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-red-600">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {feedbackError}
                </p>
              )}
              <div className="mt-4 flex gap-2">
                <Button
                  variant="accent"
                  size="sm"
                  loading={sendingFeedback}
                  disabled={feedbackChoice === null || (feedbackChoice === false && !feedbackReason)}
                  onClick={submitFeedback}
                >
                  <ClipboardCheck size={15} /> {t('docview.acceptance.send')}
                </Button>
                {editingFeedback && (
                  <Button variant="ghost" size="sm" onClick={() => { setEditingFeedback(false); setFeedbackError(''); }}>
                    {t('common.cancel')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {isGenerated && reworkOpen && !reworking && (
        <div className="card print:hidden mt-5 p-6 animate-fade-up">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-forest-900">{t('docview.modifyTitle')}</h2>
              <p className="mt-1 text-sm text-ink/55">{t('docview.modifyHint')}</p>
            </div>
            <button
              onClick={() => setReworkOpen(false)}
              className="rounded-lg p-1.5 text-ink/35 transition hover:bg-sand-200 hover:text-ink"
              title={t('common.cancel')}
            >
              <X size={16} />
            </button>
          </div>
          <textarea
            className="input mt-4 w-full"
            rows={3}
            maxLength={2000}
            placeholder={t('docview.modifyPlaceholder')}
            value={reworkText}
            onChange={(e) => setReworkText(e.target.value)}
          />
          {reworkError && (
            <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-red-600">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {reworkError}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-1.5 text-xs text-ink/45">
              <Coins size={13} className="text-gold-600" />
              {t('docview.modifyCost', { count: docType?.credits_cost ?? 0 })}
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setReworkOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="accent" size="sm" loading={reworking} onClick={rework}>
                <Wand2 size={15} />
                {t('docview.modifySend')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {isGenerated && versionsOpen && (
        <div className="card print:hidden mt-5 p-6 animate-fade-up">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-forest-900">
                <History size={16} className="mr-1.5 inline text-forest-700" />
                {t('docview.historyTitle')}
              </h2>
              <p className="mt-1 text-sm text-ink/55">{t('docview.historyHint', { version: doc.version })}</p>
            </div>
            <button
              onClick={() => setVersionsOpen(false)}
              className="rounded-lg p-1.5 text-ink/35 transition hover:bg-sand-200 hover:text-ink"
              title={t('common.cancel')}
            >
              <X size={16} />
            </button>
          </div>
          {versions.length === 0 ? (
            <p className="mt-4 text-sm text-ink/50">{t('docview.historyEmpty')}</p>
          ) : (
            <ul className="mt-4 space-y-2">
              {versions.map((v) => {
                const isCurrent = v.version === doc.version;
                const srcLabel =
                  v.source === 'generated'
                    ? t('docview.versionGenerated')
                    : v.source === 'rework'
                      ? t('docview.versionRework')
                      : v.source === 'renewed'
                        ? t('docview.versionRenewed')
                        : t('docview.versionRestore');
                return (
                  <li
                    key={v.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                      isCurrent ? 'border-forest-300 bg-forest-50' : 'border-ink/10 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2.5 text-sm">
                      <span className="font-semibold text-forest-900">{t('docview.versionLabel', { version: v.version })}</span>
                      <span className="rounded-md bg-sand-200 px-2 py-0.5 text-xs font-medium text-ink/55">{srcLabel}</span>
                      {v.conformity_score !== null && (
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                            v.conformity_score >= 80 ? 'bg-forest-100 text-forest-700' : 'bg-gold-400/20 text-gold-600'
                          }`}
                        >
                          {t('docview.versionScore', { score: v.conformity_score })}
                        </span>
                      )}
                      <span className="text-xs text-ink/40">
                        {new Date(v.created_at + 'Z').toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    {!isCurrent && doc.status !== 'archived' && (
                      <Button
                        variant="soft"
                        size="sm"
                        loading={restoring === v.version}
                        onClick={() => restore(v.version)}
                      >
                        <RotateCcw size={13} />
                        {t('docview.restore')}
                      </Button>
                    )}
                    {isCurrent && <span className="text-xs font-semibold text-forest-700">{t('docview.currentVersion')}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {doc.status === 'error' && doc.error && (
        <div className="mt-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">{t('docview.genFailedTitle')}</p>
            <p className="mt-0.5 text-red-600">{doc.error}</p>
            <p className="mt-1 text-xs text-red-500">{t('docview.refunded')}</p>
          </div>
        </div>
      )}

      <div className="mt-7 grid gap-6 lg:grid-cols-[1fr_320px] print:block">
        <div className="min-w-0">
          {!isGenerated && doc.status !== 'error' ? (
            <div className="card p-8">
              <div className="mx-auto max-w-md text-center">
                <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-forest-100 text-forest-700">
                  <Sparkles size={28} />
                </span>
                <h2 className="mt-5 font-display text-xl font-semibold text-forest-900">{t('docview.readyTitle')}</h2>
                <p className="mt-2 text-sm leading-relaxed text-ink/55">
                  {t('docview.readyText', { country: doc.country ?? t('docview.selectedCountry') })}
                </p>
                <Button variant="accent" className="mt-6" onClick={generate} loading={isGenerating}>
                  <Sparkles size={16} />
                  {t('docview.launchGeneration')}
                </Button>
                <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-ink/40">
                  <Coins size={13} className="text-gold-600" />
                  {t('docview.cost', { count: docType?.credits_cost ?? 0 })}
                </p>
              </div>
            </div>
          ) : isGenerating ? (
            <div className="card p-8">
              <div className="mx-auto max-w-md text-center">
                <div className="flex justify-center gap-2">
                  {(reworking ? [t('docview.modifyStep')] : [t('docview.stepDrafting'), t('docview.stepAdapting'), t('docview.stepReviewing')]).map((s, i) => (
                    <span key={s} className="flex items-center gap-2 text-xs font-semibold text-ink/50">
                      {i > 0 && <span className="text-ink/20">→</span>}
                      <span className="flex items-center gap-1.5">
                        <Loader2 size={12} className="animate-spin text-clay-500" />
                        {s}
                      </span>
                    </span>
                  ))}
                </div>
                <h2 className="mt-5 font-display text-xl font-semibold text-forest-900">{t('docview.workingTitle')}</h2>
                <p className="mt-2 text-sm text-ink/55">{t('docview.workingText')}</p>
              </div>
            </div>
          ) : (
            <div className="card overflow-hidden print:border-0 print:shadow-none">
              <div className="print:hidden flex items-center gap-1 border-b border-ink/5 bg-sand-50/60 px-2">
                <button
                  onClick={() => setTab('content')}
                  className={`inline-flex items-center gap-1.5 rounded-t-lg border-b-2 px-4 py-3 text-sm font-semibold transition ${tab === 'content' ? 'border-forest-700 text-forest-900' : 'border-transparent text-ink/45 hover:text-forest-900'}`}
                >
                  <Eye size={15} /> {t('docview.tabPreview')}
                </button>
                <button
                  onClick={() => setTab('form')}
                  className={`inline-flex items-center gap-1.5 rounded-t-lg border-b-2 px-4 py-3 text-sm font-semibold transition ${tab === 'form' ? 'border-forest-700 text-forest-900' : 'border-transparent text-ink/45 hover:text-forest-900'}`}
                >
                  <PencilLine size={15} /> {t('docview.tabInfo')}
                </button>
              </div>
              <div className="max-h-[65vh] overflow-y-auto p-8 sm:p-10 print:max-h-none print:overflow-visible print:p-0">
                {tab === 'content' ? (
                  <Markdown content={doc.content ?? ''} template={docType?.template ?? 'letter'} templateConfig={docType?.template_config} />
                ) : (
                  <div>
                    <div className="grid gap-5 md:grid-cols-2">
                      {(docType?.fields ?? []).map((field) => (
                        <div key={field.name} className={field.type === 'textarea' ? 'md:col-span-2' : ''}>
                          <Field
                            field={field}
                            value={values[field.name] ?? ''}
                            onChange={(v) => setValues((prev) => ({ ...prev, [field.name]: v }))}
                          />
                        </div>
                      ))}
                    </div>
                    <div className="mt-6 flex justify-end">
                      <Button variant="primary" onClick={saveForm}>
                        {t('common.save')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <aside className="print:hidden space-y-5">
          <div className="card p-5">
            <h3 className="flex items-center gap-2 font-display text-base font-semibold text-forest-900">
              <FileText size={17} className="text-forest-600" /> {t('docview.summary')}
            </h3>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between"><dt className="text-ink/50">{t('docview.sumType')}</dt><dd className="font-medium text-ink">{docType?.name ? trDb(docType.name) : ''}</dd></div>
              <div className="flex justify-between"><dt className="text-ink/50">{t('docview.sumCountry')}</dt><dd className="font-medium text-ink">{doc.country ? trDb(doc.country) : '—'}</dd></div>
              <div className="flex justify-between"><dt className="text-ink/50">{t('docview.sumLanguage')}</dt><dd className="font-medium text-ink">{doc.language === 'fr' ? t('docview.sumLanguageFr') : t('docview.sumLanguageEn')}</dd></div>
              <div className="flex justify-between"><dt className="text-ink/50">{t('docview.sumCredits')}</dt><dd className="font-medium text-ink">{t('docview.consumed', { count: doc.credits_charged })}</dd></div>
            </dl>
          </div>

          {trace.length > 0 && (
            <div className="card p-5">
              <h3 className="font-display text-base font-semibold text-forest-900">{t('docview.agentsUsed')}</h3>
              <ol className="mt-4 space-y-3">
                {trace.map((tr, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-forest-800 text-xs font-bold text-sand-50">{i + 1}</span>
                    <div>
                      <p className="text-sm font-semibold text-ink">{tr.agent}</p>
                      <p className="text-xs text-ink/45">{tr.model}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="card bg-forest-900 p-5 text-sand-50">
            <h3 className="font-display text-base font-semibold">{t('docview.adviceTitle')}</h3>
            <p className="mt-2 text-sm leading-relaxed text-sand-200/70">
              {t('docview.adviceText')}
              <span className="text-ink/40"> [ ]</span> si nécessaire avant l'utilisation officielle.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function ConformityBadge({ conformity, open, onToggle }: { conformity: ConformitySummary; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  if (conformity.status === 'conform') {
    return (
      <span
        className="badge cursor-pointer bg-forest-100 text-forest-700 transition hover:bg-forest-200"
        onClick={onToggle}
        title={conformity.variant_name ? t('docview.conformity.verifiedSource', { variant: conformity.variant_name }) : undefined}
      >
        <BadgeCheck size={14} />
        {t('docview.conformity.conform')}
        {conformity.variant_name && <span className="opacity-70">· {conformity.variant_name}</span>}
      </span>
    );
  }
  if (conformity.status === 'warning') {
    return (
      <span
        className="badge cursor-pointer bg-gold-400/15 text-gold-600 transition hover:bg-gold-400/30"
        onClick={onToggle}
        title={t('docview.conformity.warningHint')}
      >
        <AlertTriangle size={14} />
        {t('docview.conformity.toCheck')}
        <ChevronDown size={13} className={`transition ${open ? 'rotate-180' : ''}`} />
      </span>
    );
  }
  return (
    <span
      className="badge cursor-pointer bg-red-100 text-red-700 transition hover:bg-red-200"
      onClick={onToggle}
      title={t('docview.conformity.nonconformHint')}
    >
      <ShieldAlert size={14} />
      {t('docview.conformity.nonconform')}
      <ChevronDown size={13} className={`transition ${open ? 'rotate-180' : ''}`} />
    </span>
  );
}

import { useState, useEffect, useCallback, useRef } from 'react';
import { Loader2, CheckCircle, XCircle, Clock, ExternalLink, Copy, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import type { PaymentInitiateResponse, PaymentStatus } from '../../lib/types';

interface PaymentWaitingProps {
  payment: PaymentInitiateResponse;
  packageName: string;
  onSuccess: () => void;
  onRetry: () => void;
  onCancel: () => void;
}

const POLL_INTERVAL = 3000; // 3 seconds
const CHECK_EVERY = 5; // un appel sur 5 interroge K-PAY, au cas où sa confirmation se perd
const MAX_POLL_TIME = 5 * 60 * 1000; // 5 minutes

export default function PaymentWaiting({
  payment,
  packageName,
  onSuccess,
  onRetry,
  onCancel,
}: PaymentWaitingProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<PaymentStatus | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [copied, setCopied] = useState(false);

  const polls = useRef(0);

  // Poll for payment status
  const checkStatus = useCallback(async () => {
    try {
      polls.current += 1;
      const action = polls.current % CHECK_EVERY === 0 ? 'check' : 'status';
      const result = await api.get<PaymentStatus>(`/api/payments/${payment.orderId}/${action}`);
      setStatus(result);

      if (result.status === 'succeeded') {
        onSuccess();
      } else if (result.status === 'failed' || result.status === 'cancelled') {
        // Show error state, user can retry
      }
    } catch {
      // Ignore polling errors
    }
  }, [payment.orderId, onSuccess]);

  useEffect(() => {
    const interval = setInterval(() => {
      checkStatus();
      setElapsed((prev) => prev + POLL_INTERVAL);
    }, POLL_INTERVAL);

    return () => clearInterval(interval);
  }, [checkStatus]);

  // Auto-cancel after 5 minutes
  useEffect(() => {
    if (elapsed >= MAX_POLL_TIME) {
      onCancel();
    }
  }, [elapsed, onCancel]);

  const formatTime = (ms: number) => {
    const seconds = Math.floor(ms / 1000);
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Success state
  if (status?.status === 'succeeded') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-xl">
          <CheckCircle size={64} className="mx-auto text-green-500" />
          <h2 className="mt-4 font-display text-xl font-semibold text-forest-900">
            {t('payment.success')}
          </h2>
          <p className="mt-2 text-sm text-ink/50">
            {t('payment.successMessage', { package: packageName })}
          </p>
          <button onClick={onSuccess} className="btn-accent mt-6 w-full">
            {t('payment.continue')}
          </button>
        </div>
      </div>
    );
  }

  // Failed state
  if (status?.status === 'failed' || status?.status === 'cancelled') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-xl">
          <XCircle size={64} className="mx-auto text-red-500" />
          <h2 className="mt-4 font-display text-xl font-semibold text-forest-900">
            {t('payment.failed')}
          </h2>
          <p className="mt-2 text-sm text-ink/50">
            {t('payment.failedMessage')}
          </p>
          <div className="mt-6 flex gap-3">
            <button onClick={onRetry} className="btn-ghost flex-1">
              <RefreshCw size={16} className="mr-2 inline" />
              {t('payment.retry')}
            </button>
            <button onClick={onCancel} className="btn-accent flex-1">
              {t('payment.cancel')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Waiting state
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        {/* Header */}
        <div className="text-center">
          <Loader2 size={48} className="mx-auto animate-spin text-forest-600" />
          <h2 className="mt-4 font-display text-xl font-semibold text-forest-900">
            {t('payment.waiting')}
          </h2>
          <p className="mt-2 text-sm text-ink/50">
            {t('payment.waitingMessage')}
          </p>
        </div>

        {/* Payment URL redirect */}
        {payment.paymentUrl && (
          <div className="mt-6 rounded-xl bg-forest-50 p-4">
            <p className="text-sm font-medium text-forest-800">
              {t('payment.redirectMessage')}
            </p>
            <a
              href={payment.paymentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 flex items-center gap-2 text-sm text-forest-600 hover:text-forest-700"
            >
              <ExternalLink size={14} />
              {t('payment.openPaymentPage')}
            </a>
          </div>
        )}

        {/* Timer */}
        <div className="mt-6 flex items-center justify-center gap-2 text-sm text-ink/50">
          <Clock size={14} />
          <span>
            {t('payment.timeRemaining')}: {formatTime(MAX_POLL_TIME - elapsed)}
          </span>
        </div>

        {/* Progress bar */}
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-clay-100">
          <div
            className="h-full bg-forest-500 transition-all duration-1000"
            style={{ width: `${(elapsed / MAX_POLL_TIME) * 100}%` }}
          />
        </div>

        {/* Instructions */}
        <div className="mt-6 space-y-3">
          <p className="text-sm font-medium text-forest-800">
            {t('payment.instructions')}
          </p>
          <ol className="list-inside list-decimal space-y-2 text-sm text-ink/60">
            <li>{t('payment.instruction1')}</li>
            <li>{t('payment.instruction2')}</li>
            <li>{t('payment.instruction3')}</li>
          </ol>
        </div>

        {/* Reference ID */}
        <div className="mt-4 flex items-center justify-between rounded-lg bg-clay-50 px-3 py-2">
          <span className="text-xs text-ink/40">{t('payment.reference')}</span>
          <div className="flex items-center gap-2">
            <code className="text-xs font-mono text-forest-700">{payment.kpayRefId}</code>
            <button
              onClick={() => copyToClipboard(payment.kpayRefId)}
              className="text-ink/40 hover:text-ink/70"
            >
              <Copy size={12} />
            </button>
          </div>
        </div>

        {copied && (
          <p className="mt-1 text-center text-xs text-green-600">
            {t('payment.copied')}
          </p>
        )}

        {/* Cancel button */}
        <button
          onClick={onCancel}
          className="mt-6 w-full text-center text-sm text-ink/40 hover:text-ink/70"
        >
          {t('payment.cancelPayment')}
        </button>
      </div>
    </div>
  );
}

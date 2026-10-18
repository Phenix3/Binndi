import React from 'react';

export function Card({ className = '', children, onClick }: { className?: string; children: React.ReactNode; onClick?: () => void }) {
  return (
    <div className={`rounded-2xl bg-white border border-ink/5 shadow-card ${className}`} onClick={onClick} style={{ cursor: onClick ? 'pointer' : undefined }}>{children}</div>
  );
}

export function CardHeader({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <div className={`border-b border-ink/5 px-6 py-4 ${className}`}>{children}</div>;
}

export function CardTitle({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <h3 className={`text-sm font-semibold text-ink ${className}`}>{children}</h3>;
}

export function CardContent({ className = '', children }: { className?: string; children: React.ReactNode }) {
  return <div className={`px-6 py-4 ${className}`}>{children}</div>;
}

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Monitor,
  Rocket,
  Save,
  ShieldCheck,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Primitives';
import { Modal } from '../../ui/Modal';

export type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

export interface StudioValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function StudioWorkspaceFrame({
  title,
  subtitle,
  scopeBadge,
  statusText,
  onSaveDraft,
  onValidate,
  onPublish,
  saving,
  validating,
  publishing,
  warnings = [],
  validationResult,
  releasesPath = '/admin/studio/releases',
  outlinePane,
  previewPane,
  inspectorPane,
}: {
  title: string;
  subtitle: string;
  scopeBadge?: React.ReactNode;
  statusText?: string;
  onSaveDraft?: () => void;
  onValidate?: () => void;
  onPublish?: () => void;
  saving?: boolean;
  validating?: boolean;
  publishing?: boolean;
  warnings?: string[];
  validationResult?: StudioValidationResult | null;
  releasesPath?: string;
  outlinePane: React.ReactNode;
  previewPane: React.ReactNode;
  inspectorPane: React.ReactNode;
}) {
  return (
    <div className="space-y-4">
      <div
        data-corbel-hero=""
        className="flex flex-wrap items-center justify-between gap-3 text-white border border-white/15 rounded-[22px] px-5 py-4 shadow-[0_18px_36px_-22px_rgba(15,35,50,0.45)]"
        style={{
          background:
            'var(--admin-banner-bg, linear-gradient(135deg, #1f4d6a 0%, #16374d 68%, #1d4a44 100%))',
        }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-lg font-display font-bold text-white tracking-tight">{title}</h1>
            {scopeBadge}
            {statusText && (
              <span className="text-[11px] font-mono text-white/90 bg-white/12 border border-white/20 px-2.5 py-0.5 rounded-full">
                {statusText}
              </span>
            )}
          </div>
          <p className="text-xs text-white/75 mt-1">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <Link
            to={releasesPath}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-white/20 bg-white/10 text-xs font-medium text-white hover:bg-white/20 transition-colors"
          >
            <History className="h-3.5 w-3.5" /> History &amp; Rollback
          </Link>
          {onValidate && (
            <Button size="sm" variant="secondary" loading={validating} onClick={onValidate} className="rounded-full">
              <ShieldCheck className="h-3.5 w-3.5" /> Validate
            </Button>
          )}
          {onSaveDraft && (
            <Button size="sm" variant="secondary" loading={saving} onClick={onSaveDraft} className="rounded-full">
              <Save className="h-3.5 w-3.5" /> Save Draft
            </Button>
          )}
          {onPublish && (
            <Button
              size="sm"
              loading={publishing}
              onClick={onPublish}
              className="bg-white hover:bg-white/90 text-[#14202a] font-semibold border-0 rounded-full px-4"
            >
              <Rocket className="h-3.5 w-3.5" /> Publish Live
            </Button>
          )}
        </div>
      </div>

      {validationResult && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-start gap-2 ${
            validationResult.valid
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {validationResult.valid ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          )}
          <div className="space-y-0.5">
            <p className="font-semibold">
              {validationResult.valid
                ? 'Schema & security validation passed cleanly'
                : 'Validation detected configuration issues'}
            </p>
            {validationResult.errors.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5">
                {validationResult.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            )}
            {validationResult.warnings.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5">
                {validationResult.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Pre-publish checks</p>
            <ul className="list-disc pl-4 mt-0.5 space-y-0.5">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[260px_minmax(0,1fr)_320px] gap-4 items-start">
        <Card className="p-3.5 space-y-3">{outlinePane}</Card>
        <div className="min-w-0">{previewPane}</div>
        <Card className="p-4 space-y-4">{inspectorPane}</Card>
      </div>
    </div>
  );
}

export function ViewportPreviewFrame({
  title = 'Live Preview',
  viewport,
  onViewportChange,
  children,
}: {
  title?: string;
  viewport: PreviewViewport;
  onViewportChange: (v: PreviewViewport) => void;
  children: React.ReactNode;
}) {
  const widthClass =
    viewport === 'mobile' ? 'max-w-[390px]' : viewport === 'tablet' ? 'max-w-[768px]' : 'w-full';

  return (
    <Card className="overflow-hidden border-[#E5E7EB]">
      <div className="h-10 bg-[#FAFAFA] border-b border-[#E5E7EB] px-3 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#4B5563] inline-flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#059669]" />
          {title}
        </span>
        <div className="flex items-center gap-1">
          {[
            { id: 'desktop' as const, icon: Monitor, label: 'Desktop' },
            { id: 'tablet' as const, icon: Tablet, label: 'Tablet' },
            { id: 'mobile' as const, icon: Smartphone, label: 'Mobile' },
          ].map((btn) => {
            const Icon = btn.icon;
            return (
              <button
                key={btn.id}
                type="button"
                title={btn.label}
                onClick={() => onViewportChange(btn.id)}
                className={`p-1.5 rounded-full text-xs transition-colors ${
                  viewport === btn.id
                    ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                    : 'text-[var(--cb-muted,#4c5a65)] hover:bg-[var(--cb-well,rgba(20,32,42,0.06))]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
        </div>
      </div>

      <div className="bg-[#F3F4F6] p-3 overflow-x-auto max-h-[680px] overflow-y-auto">
        <div className={`${widthClass} mx-auto bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-sm transition-all`}>
          {children}
        </div>
      </div>
    </Card>
  );
}

export function PublishReleaseModal({
  open,
  onClose,
  onConfirm,
  loading,
  domainLabel,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (releaseNotes: string) => void;
  loading?: boolean;
  domainLabel: string;
}) {
  const [notes, setNotes] = useState('');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Publish ${domainLabel}`}
      description="Atomically promotes this validated draft to the active pointer and archives the prior published snapshot for instant rollback."
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            loading={loading}
            onClick={() => {
              onConfirm(notes);
              setNotes('');
            }}
          >
            <Rocket className="h-3.5 w-3.5" /> Confirm Publish
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <label className="text-xs font-medium text-[#111827]">Release Notes (optional, audited)</label>
        <textarea
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. Updated homepage hero CTA and annual pricing copy"
          className="w-full p-2.5 rounded-lg border border-[#E5E7EB] text-xs"
        />
      </div>
    </Modal>
  );
}

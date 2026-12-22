import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Badge } from '../ui/Primitives';

interface ImportIssue {
  rowIndex: number;
  phone: string;
  reason: string;
  message: string;
}

interface ImportPreviewDTO {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  suppressedCount: number;
  invalidCount: number;
  validSample: Array<{
    rowIndex: number;
    firstName: string;
    lastName: string;
    phoneE164: string;
    company: string | null;
    country: string | null;
  }>;
  issues: ImportIssue[];
}

interface ImportCommitDTO extends ImportPreviewDTO {
  importedCount: number;
}

const TARGET_FIELDS = [
  'first_name',
  'last_name',
  'phone',
  'email',
  'company',
  'country',
  'timezone',
  'list_name',
  'assigned_sdr',
  'consent_status',
  'source',
] as const;

function parseSimpleCsv(text: string): { headers: string[]; rows: string[][] } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return { headers: [], rows: [] };
  const splitLine = (line: string) =>
    line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, ''));
  const headers = splitLine(lines[0]);
  const rows = lines.slice(1).map(splitLine);
  return { headers, rows };
}

function autoMapColumns(headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const field of TARGET_FIELDS) {
    const match = headers.find((h) => {
      const norm = h.toLowerCase().replace(/[^a-z0-9]/g, '');
      const target = field.replace(/_/g, '');
      return (
        norm === target ||
        (field === 'phone' && ['phonenumber', 'mobile', 'tel', 'telephone'].includes(norm)) ||
        (field === 'first_name' && ['firstname', 'name', 'fname'].includes(norm)) ||
        (field === 'last_name' && ['lastname', 'lname'].includes(norm))
      );
    });
    if (match) map[field] = match;
  }
  return map;
}

export function LeadImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const pushToast = useToastStore((s) => s.push);
  const [csvText, setCsvText] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [defaultCountry, setDefaultCountry] = useState('US');
  const [defaultListName, setDefaultListName] = useState('');
  const [preview, setPreview] = useState<ImportPreviewDTO | null>(null);

  const handleCsvInput = (text: string) => {
    setCsvText(text);
    setPreview(null);
    const parsed = parseSimpleCsv(text);
    setHeaders(parsed.headers);
    setRawRows(parsed.rows);
    setMapping(autoMapColumns(parsed.headers));
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => handleCsvInput(String(reader.result ?? ''));
    reader.readAsText(file);
  };

  const buildMappedRows = () =>
    rawRows.map((cells) => {
      const obj: Record<string, string> = {};
      for (const field of TARGET_FIELDS) {
        const headerName = mapping[field];
        if (!headerName) continue;
        const idx = headers.indexOf(headerName);
        if (idx >= 0 && cells[idx] !== undefined) {
          obj[field] = cells[idx];
        }
      }
      return obj;
    });

  const previewMutation = useMutation({
    mutationFn: () =>
      api.post<ImportPreviewDTO>('/dialer/leads/import-preview', {
        rows: buildMappedRows(),
        defaultCountry,
        defaultListName: defaultListName.trim() || undefined,
        defaultSource: 'CSV',
      }),
    onSuccess: (res) => setPreview(res),
    onError: (e) =>
      pushToast({
        title: 'Preview failed',
        description: e instanceof ApiClientError ? e.message : 'Check CSV format',
        variant: 'error',
      }),
  });

  const commitMutation = useMutation({
    mutationFn: () =>
      api.post<ImportCommitDTO>('/dialer/leads/import', {
        rows: buildMappedRows(),
        defaultCountry,
        defaultListName: defaultListName.trim() || undefined,
        defaultSource: 'CSV',
      }),
    onSuccess: (res) => {
      pushToast({
        title: `Imported ${res.importedCount} lead(s) to Smart Dialer`,
        description:
          res.invalidCount + res.duplicateCount + res.suppressedCount > 0
            ? `${res.duplicateCount} duplicates · ${res.suppressedCount} DNC/revoked · ${res.invalidCount} invalid skipped`
            : undefined,
        variant: 'success',
      });
      setCsvText('');
      setHeaders([]);
      setRawRows([]);
      setPreview(null);
      onImported();
      onClose();
    },
    onError: (e) =>
      pushToast({
        title: 'Import failed',
        description: e instanceof ApiClientError ? e.message : 'Unable to import leads',
        variant: 'error',
      }),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import Leads to Smart Dialer (CSV)"
      description="Validates E.164 phone numbers with libphonenumber, detects duplicates, and enforces Do-Not-Call & consent checks before import."
      maxWidthClass="max-w-2xl"
      footer={
        <>
          <Button size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {!preview ? (
            <Button
              size="sm"
              loading={previewMutation.isPending}
              disabled={rawRows.length === 0 || !mapping.phone || !mapping.first_name}
              onClick={() => previewMutation.mutate()}
            >
              Validate &amp; Preview ({rawRows.length} rows)
            </Button>
          ) : (
            <Button
              size="sm"
              loading={commitMutation.isPending}
              disabled={preview.validCount === 0}
              onClick={() => commitMutation.mutate()}
              className="bg-[#059669] hover:bg-[#047857] text-white border-0"
            >
              Import {preview.validCount} Valid Lead(s)
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="List Name (Optional)"
            placeholder="Q1 Enterprise Outbound"
            value={defaultListName}
            onChange={(e) => setDefaultListName(e.target.value)}
          />
          <Input
            label="Default Country (ISO-2)"
            placeholder="US"
            value={defaultCountry}
            onChange={(e) => setDefaultCountry(e.target.value.toUpperCase().slice(0, 2))}
          />
        </div>

        {/* File Upload + Paste Area */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5">
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" /> CSV File or Paste Rows
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer">
              <Upload className="h-3.5 w-3.5" /> Upload .csv
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => handleFileUpload(e.target.files?.[0])}
              />
            </label>
          </div>
          <textarea
            rows={4}
            value={csvText}
            onChange={(e) => handleCsvInput(e.target.value)}
            placeholder={'first_name,last_name,phone,email,company,country,timezone\nAlex,Rivera,+14155552671,alex@acme.io,Acme Corp,US,America/New_York'}
            className="w-full p-3 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] focus:bg-white text-xs font-mono"
          />
        </div>

        {/* Field Mapping */}
        {headers.length > 0 && !preview && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#111827]">Field Mapping ({rawRows.length} rows detected)</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-44 overflow-y-auto p-3 rounded-xl bg-[#F8FAFC] border border-[#E5E7EB]">
              {TARGET_FIELDS.map((field) => (
                <div key={field} className="space-y-1">
                  <label className="block text-[10.5px] font-mono font-semibold text-[#4B5563]">
                    {field}
                    {(field === 'first_name' || field === 'phone') && (
                      <span className="text-rose-600"> *</span>
                    )}
                  </label>
                  <select
                    value={mapping[field] ?? ''}
                    onChange={(e) => setMapping((m) => ({ ...m, [field]: e.target.value }))}
                    className="w-full h-7 px-2 rounded-lg border border-[#E5E7EB] bg-white text-[11px]"
                  >
                    <option value="">— Skip —</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Validation Preview Report */}
        {preview && (
          <div className="space-y-3">
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                <p className="text-base font-bold text-emerald-700 tabular-nums">{preview.validCount}</p>
                <p className="text-[10px] font-semibold text-emerald-800">Valid E.164</p>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                <p className="text-base font-bold text-amber-700 tabular-nums">{preview.duplicateCount}</p>
                <p className="text-[10px] font-semibold text-amber-800">Duplicates</p>
              </div>
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                <p className="text-base font-bold text-rose-700 tabular-nums">{preview.suppressedCount}</p>
                <p className="text-[10px] font-semibold text-rose-800">DNC / Revoked</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-100 border border-slate-200">
                <p className="text-base font-bold text-slate-700 tabular-nums">{preview.invalidCount}</p>
                <p className="text-[10px] font-semibold text-slate-600">Invalid</p>
              </div>
            </div>

            {preview.validSample.length > 0 && (
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/30 p-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-emerald-900 inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Valid E.164 Sample
                </p>
                <div className="max-h-28 overflow-y-auto divide-y divide-emerald-100 text-[11px]">
                  {preview.validSample.slice(0, 6).map((r) => (
                    <div key={r.rowIndex} className="py-1 flex items-center justify-between gap-2">
                      <span className="font-medium text-[#111827] truncate">
                        {r.firstName} {r.lastName} {r.company ? `· ${r.company}` : ''}
                      </span>
                      <span className="font-mono text-emerald-800 shrink-0">{r.phoneE164}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {preview.issues.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-rose-900 inline-flex items-center gap-1">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600" /> Rejected / Skipped Rows ({preview.issues.length})
                </p>
                <div className="max-h-28 overflow-y-auto divide-y divide-rose-100 text-[11px]">
                  {preview.issues.slice(0, 10).map((iss, i) => (
                    <div key={`${iss.rowIndex}-${i}`} className="py-1 flex items-center justify-between gap-2">
                      <span className="text-rose-900">
                        Row {iss.rowIndex}: {iss.message}
                      </span>
                      <Badge variant="danger">{iss.reason}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

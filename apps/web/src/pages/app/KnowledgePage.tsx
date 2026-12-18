import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Plus, Search, Trash2 } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';

interface DocDTO {
  id: string;
  title: string;
  sourceType: string;
  status: string;
  chunkCount: number;
  createdAt: string;
}

interface CitationDTO {
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  score: number;
  excerpt: string;
}

export function KnowledgePage() {
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [title, setTitle] = useState('');
  const [sourceType, setSourceType] = useState('manual');
  const [content, setContent] = useState('');
  const [testQuery, setTestQuery] = useState('');
  const [citations, setCitations] = useState<CitationDTO[]>([]);

  const docsQuery = useQuery({
    queryKey: ['knowledge-docs', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<DocDTO[]>('/knowledge/documents'),
    enabled: Boolean(activeOrgId),
  });

  const ingestMutation = useMutation({
    mutationFn: () => api.post('/knowledge/documents', { title, sourceType, content }),
    onSuccess: () => {
      setTitle('');
      setContent('');
      queryClient.invalidateQueries({ queryKey: ['knowledge-docs'] });
      pushToast({ title: 'Document chunked and indexed for RAG', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Ingestion failed',
        description: err instanceof ApiClientError ? err.message : 'Check content length',
        variant: 'error',
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/knowledge/documents/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['knowledge-docs'] });
      pushToast({ title: 'Document deleted', variant: 'default' });
    },
  });

  const retrieveMutation = useMutation({
    mutationFn: () => api.post<CitationDTO[]>('/knowledge/retrieve', { query: testQuery }),
    onSuccess: (res) => setCitations(res),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">Knowledge Base (RAG)</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Tenant-isolated product documentation, pricing sheets, and FAQs used to ground AI replies.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Ingest Form */}
        <Card className="lg:col-span-5 p-5 space-y-4 h-fit">
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-2">
            <Plus className="h-4 w-4" /> Add Approved Knowledge
          </h2>
          <Input
            label="Document Title"
            placeholder="2026 Enterprise Pricing & SLA Policy"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">Source Type</label>
            <select
              aria-label="Source Type"
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value)}
              className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
            >
              <option value="manual">Manual Entry</option>
              <option value="faq">FAQ</option>
              <option value="txt">TXT / Policy</option>
              <option value="pdf">PDF Extracted Text</option>
              <option value="docx">DOCX Extracted Text</option>
              <option value="url">Website Content</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#374151] mb-1">Content</label>
            <textarea
              rows={6}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Paste approved product specs, pricing tiers, or FAQ answers..."
              aria-label="Knowledge content"
              className="w-full rounded-lg border border-[#E5E7EB] p-3 text-xs"
            />
          </div>
          <Button
            loading={ingestMutation.isPending}
            disabled={title.trim().length < 2 || content.trim().length < 10}
            onClick={() => ingestMutation.mutate()}
            className="w-full"
          >
            Ingest & Index Document
          </Button>
        </Card>

        {/* Right Column: Documents + Retrieval Diagnostics */}
        <div className="lg:col-span-7 space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#111827]">Indexed Documents</h2>
              <Badge variant="neutral">{docsQuery.data?.length ?? 0} docs</Badge>
            </div>
            {docsQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : !docsQuery.data?.length ? (
              <EmptyState
                icon={<BookOpen className="h-5 w-5" />}
                title="No knowledge documents yet"
                description="Add approved company documentation so AI agents answer accurately without hallucinating."
              />
            ) : (
              <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg">
                {docsQuery.data.map((d) => (
                  <div key={d.id} className="p-3.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-[#111827]">{d.title}</p>
                      <p className="text-[11px] text-[#6B7280]">
                        {d.sourceType.toUpperCase()} · {d.chunkCount} chunks
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="success">{d.status}</Badge>
                      <button
                        onClick={() => deleteMutation.mutate(d.id)}
                        className="p-1 text-[#9CA3AF] hover:text-[#DC2626]"
                        aria-label="Delete document"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#111827]">
              Knowledge Retrieval Diagnostics
            </h2>
            <div className="flex gap-2">
              <input
                value={testQuery}
                onChange={(e) => setTestQuery(e.target.value)}
                placeholder="Ask a question to test semantic RAG retrieval..."
                aria-label="Test question"
                className="flex-1 h-9 rounded-lg border border-[#E5E7EB] px-3 text-xs"
              />
              <Button
                size="sm"
                loading={retrieveMutation.isPending}
                disabled={testQuery.trim().length < 2}
                onClick={() => retrieveMutation.mutate()}
              >
                <Search className="h-3.5 w-3.5" /> Retrieve
              </Button>
            </div>
            {citations.length > 0 && (
              <div className="space-y-2.5">
                {citations.map((c) => (
                  <div
                    key={`${c.documentId}-${c.chunkIndex}`}
                    className="p-3 rounded-lg bg-[#F8F9FB] border border-[#E5E7EB] text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#111827]">
                        {c.documentTitle} (chunk #{c.chunkIndex})
                      </span>
                      <Badge variant="brand">Score {c.score}</Badge>
                    </div>
                    <p className="text-[#4B5563] leading-relaxed">{c.excerpt}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

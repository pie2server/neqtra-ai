import { prisma } from '@neqtra/database';
import { rankKnowledgeChunks } from '@neqtra/ai-engine';

/**
 * The passages of a business's own documents that fit a question best.
 * shortcut: compares up to 3,000 passages in memory; move to a vector index when a workspace has more.
 */
export async function searchKnowledge(
  scope: { organizationId: string; workspaceId?: string | null },
  query: string,
  topK?: number
) {
  const chunks = await prisma.knowledgeChunk.findMany({
    where: {
      organizationId: scope.organizationId,
      document: {
        ...(scope.workspaceId ? { workspaceId: scope.workspaceId } : {}),
        status: 'READY',
      },
    },
    select: {
      chunkIndex: true,
      content: true,
      embeddingJson: true,
      document: { select: { id: true, title: true } },
    },
    orderBy: [{ document: { createdAt: 'desc' } }, { chunkIndex: 'asc' }],
    take: 3000,
  });
  return rankKnowledgeChunks(
    query,
    chunks.map((c) => ({
      documentId: c.document.id,
      documentTitle: c.document.title,
      chunkIndex: c.chunkIndex,
      content: c.content,
      embedding: Array.isArray(c.embeddingJson) ? (c.embeddingJson as number[]) : null,
    })),
    topK
  );
}

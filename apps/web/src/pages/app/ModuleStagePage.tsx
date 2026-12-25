import { Layers } from 'lucide-react';
import { Badge, Card, EmptyState } from '../../components/ui/Primitives';

export function ModuleStagePage({
  title,
  stage,
  description,
}: {
  title: string;
  stage: string;
  description: string;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-display font-bold text-ink">{title}</h1>
          <p className="text-xs text-ink3 mt-0.5">{description}</p>
        </div>
        <Badge variant="neutral">{stage}</Badge>
      </div>
      <Card>
        <EmptyState
          icon={<Layers className="h-5 w-5" />}
          title={`${title} — Scheduled for ${stage}`}
          description="Database schema and tenant isolation boundaries are ready. Backend APIs and interactive UI for this module are implemented in the next roadmap stage with zero placeholder data."
        />
      </Card>
    </div>
  );
}

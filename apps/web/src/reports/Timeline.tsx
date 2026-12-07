import { Bot, User } from 'lucide-react';
import type { TimelineEvent } from '@ledgerly/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const timeFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

// The report's audit trail: who did what, when. Read from the append-only audit table.
export function Timeline({ events }: { events: TimelineEvent[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit trail</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="relative flex flex-col gap-5 border-l pl-6">
          {events.map((event) => (
            <li key={event.id} className="relative">
              <span className="absolute top-0.5 -left-[2.05rem] flex size-6 items-center justify-center rounded-full border bg-background">
                {event.actor ? (
                  <User className="size-3.5 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <Bot className="size-3.5 text-violet-600" aria-hidden="true" />
                )}
              </span>
              <p className="text-sm">
                <span className="font-medium">{event.actor?.name ?? 'Ledgerly'}</span>{' '}
                <span className="text-muted-foreground">·</span>{' '}
                <time className="text-xs text-muted-foreground" dateTime={event.createdAt}>
                  {timeFormat.format(new Date(event.createdAt))}
                </time>
              </p>
              <p className="text-sm text-foreground/90">{event.description}</p>
              {event.comment && (
                <blockquote className="mt-1 rounded-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap">
                  {event.comment}
                </blockquote>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

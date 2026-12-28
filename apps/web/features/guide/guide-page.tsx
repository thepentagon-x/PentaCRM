'use client';
import { PERMISSIONS } from '@pentacrm/domain/permissions';
import { Badge, Button, EmptyState, Input, cn } from '@pentacrm/ui';
import { ArrowRight, BookOpen, Lightbulb, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/page';
import { useCan } from '@/hooks/use-api';
import { useScrollToHash } from '@/hooks/use-scroll-to-hash';
import { matches } from '@/lib/match';
import { TOPICS, articleText, type Article, type Topic } from './content';

const GROUPS = ['Getting started', 'Selling', 'Talking to people', 'Results', 'Setting up'] as const;

/** Names of buttons and screens stand between ** in the text. */
const rich = (text: string): ReactNode[] =>
  text.split('**').map((part, i) =>
    i % 2 ? (
      <strong key={i} className="font-semibold">
        {part}
      </strong>
    ) : (
      part
    ),
  );

export function GuidePage() {
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim());
  useScrollToHash(true);
  const found = !query
    ? TOPICS
    : TOPICS.flatMap((t): Topic[] => {
        const articles = t.articles.filter((a) => matches(query, `${t.title} ${articleText(a)}`));
        return articles.length ? [{ ...t, articles }] : [];
      });
  const count = found.reduce((sum, t) => sum + t.articles.length, 0);
  return (
    <>
      <PageHeader title="User guide" />
      <div className="px-4 pb-4 md:px-6">
        <form role="search" className="flex max-w-xl gap-2" onSubmit={(e) => e.preventDefault()}>
          <div className="relative flex-1">
            <Search aria-hidden className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted" />
            <Input
              type="search"
              aria-label="Search the guide"
              placeholder="What do you want to do?"
              className="h-9 pl-9"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <Button type="submit" variant="primary" className="h-9">
            Search
          </Button>
        </form>
        <p role="status" className="mt-2 text-[13px] text-muted">
          {query ? `${count} ${count === 1 ? 'answer' : 'answers'} for "${query}"` : ''}
        </p>
      </div>
      <div className="grid flex-1 content-start gap-x-10 px-4 pb-24 md:px-6 lg:grid-cols-[14rem_minmax(0,44rem)]">
        <Contents topics={found} />
        {found.length === 0 ? (
          <EmptyState
            icon={<BookOpen />}
            title="No answer for this"
            action={
              <Button onClick={() => setText('')}>
                <X /> Show the whole guide
              </Button>
            }
          >
            Try one other word, such as the name of a button.
          </EmptyState>
        ) : (
          <div className="grid min-w-0 gap-12">
            {found.map((t) => (
              <TopicView key={t.id} topic={t} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** A folded list on small screens, a column that stays in view on wide ones. */
function Contents({ topics }: { topics: Topic[] }) {
  const list = GROUPS.map((group) => {
    const members = topics.filter((t) => t.group === group);
    return (
      members.length > 0 && (
        <div key={group} className="mb-4">
          <p className="mb-1 text-xs font-medium text-muted">{group}</p>
          <ul>
            {members.map((t) => (
              <li key={t.id}>
                <a href={`#${t.id}`} className="-mx-2 block rounded-md px-2 py-1 hover:bg-hover">
                  {t.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )
    );
  });
  return (
    <>
      <details className="mb-6 rounded-lg border px-4 py-2 lg:hidden">
        <summary className="font-medium">Contents</summary>
        <nav aria-label="Contents" className="mt-3">
          {list}
        </nav>
      </details>
      <nav
        aria-label="Contents"
        className="sticky top-6 hidden max-h-[calc(100dvh-3rem)] overflow-y-auto px-2 lg:block"
      >
        {list}
      </nav>
    </>
  );
}

function TopicView({ topic: t }: { topic: Topic }) {
  return (
    <section id={t.id} aria-labelledby={`${t.id}-title`} className="min-w-0 scroll-mt-6">
      <h2 id={`${t.id}-title`} className="text-xl font-bold tracking-tight">
        {t.title}
      </h2>
      <p className="mt-1 text-base text-muted">{t.intro}</p>
      <div className="mt-5 grid gap-7">
        {t.articles.map((a) => (
          <ArticleView key={a.id} article={a} />
        ))}
      </div>
    </section>
  );
}

function ArticleView({ article: a }: { article: Article }) {
  const can = useCan();
  const allowed = !a.permission || can(a.permission);
  return (
    <article id={a.id} className="grid scroll-mt-6 gap-2 leading-relaxed">
      <h3 className="text-base font-semibold">{a.title}</h3>
      {a.permission && (
        <p>
          <Badge tone={allowed ? 'gray' : 'amber'} className="whitespace-normal">
            {allowed ? 'Permission' : 'Your role does not have this permission'}: {PERMISSIONS[a.permission]}
          </Badge>
        </p>
      )}
      {a.text && <p>{rich(a.text)}</p>}
      {(['steps', 'points'] as const).map((kind) => {
        const items = a[kind];
        if (!items) return null;
        const List = kind === 'steps' ? 'ol' : 'ul';
        return (
          <List
            key={kind}
            className={cn('grid gap-1.5 pl-5 marker:text-muted', kind === 'steps' ? 'list-decimal' : 'list-disc')}
          >
            {items.map((item) => (
              <li key={item} className="pl-1">
                {rich(item)}
              </li>
            ))}
          </List>
        );
      })}
      {a.tip && (
        <p className="flex gap-2.5 rounded-md bg-shell px-3 py-2.5">
          <Lightbulb aria-label="Good to know" className="mt-0.5 size-4 shrink-0 text-muted" />
          <span>{rich(a.tip)}</span>
        </p>
      )}
      {a.open && allowed && (
        <Link href={a.open.href} className="link flex w-fit items-center gap-1">
          {a.open.label} <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      )}
    </article>
  );
}

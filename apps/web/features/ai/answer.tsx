import { cn } from '@pentacrm/ui';
import Link from 'next/link';
import { parseAnswer, type Part } from './parse';

const Line = ({ parts }: { parts: Part[] }) =>
  parts.map((p, i) =>
    p.href ? (
      <Link key={i} href={p.href} className="link">
        {p.text}
      </Link>
    ) : p.isBold ? (
      <strong key={i} className="font-semibold">
        {p.text}
      </strong>
    ) : (
      p.text
    ),
  );

/** Text from the AI, with links to records. */
export const Answer = ({ text, className }: { text: string; className?: string }) => (
  <div className={cn('grid gap-2 break-words', className)}>
    {parseAnswer(text).map((block, i) =>
      block.type === 'list' ? (
        <ul key={i} className="grid list-disc gap-1 pl-5">
          {block.lines.map((parts, n) => (
            <li key={n}>
              <Line parts={parts} />
            </li>
          ))}
        </ul>
      ) : (
        <p key={i}>
          {block.lines.map((parts, n) => (
            <span key={n} className="block">
              <Line parts={parts} />
            </span>
          ))}
        </p>
      ),
    )}
  </div>
);

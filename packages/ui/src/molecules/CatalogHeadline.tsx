export type CatalogHeadlineProps = {
  title: string;
  eyebrow?: string;
  /**
   * Part of the title to italicize. Defaults to the last word of a title with
   * two or more words. Pass false for no accent.
   */
  accent?: string | false;
  level?: 1 | 2 | 3;
  id?: string;
  className?: string;
};

export function CatalogHeadline({
  title,
  eyebrow,
  accent,
  level = 1,
  id,
  className = "",
}: CatalogHeadlineProps) {
  const Heading = `h${level}` as const;
  const text = title.trim();
  const target =
    accent ?? (/\s/.test(text) ? (text.split(/\s+/).pop() ?? false) : false);
  const start = target ? text.lastIndexOf(target) : -1;

  return (
    <div
      className={`ui-headline ui-headline-${level}${className ? ` ${className}` : ""}`}
    >
      {eyebrow && <p className="ui-headline-eyebrow">{eyebrow}</p>}
      <Heading id={id}>
        {target && start >= 0 ? (
          <>
            {text.slice(0, start)}
            <em>{target}</em>
            {text.slice(start + target.length)}
          </>
        ) : (
          text
        )}
      </Heading>
    </div>
  );
}

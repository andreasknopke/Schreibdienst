export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{title}</h2>
      <div className="space-y-1 text-sm leading-relaxed text-gray-700 dark:text-gray-300">{children}</div>
    </section>
  );
}

export function LegalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className="text-blue-600 underline dark:text-blue-400">
      {children}
    </a>
  );
}

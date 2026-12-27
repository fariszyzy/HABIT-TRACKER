import type { ReactNode } from 'react';

interface WorkspaceProps {
  children: ReactNode;
  folio: ReactNode;
  rail?: ReactNode;
  tabs?: ReactNode;
  bounded?: boolean;
}

export function Workspace({ children, folio, rail, tabs, bounded = false }: WorkspaceProps) {
  return (
    <section className="eq-book" data-bounded={bounded} data-with-rail={rail != null}>
      {tabs != null && <div className="eq-book-tabs">{tabs}</div>}
      <div className="eq-book-panes">
        {rail != null && <aside className="eq-rail">{rail}</aside>}
        <div className="eq-book-main">{children}</div>
        <aside className="eq-folio">{folio}</aside>
      </div>
    </section>
  );
}

import type { aggregateSmleSpecialties } from '../../utils/smlePresentation';

export function SpecialtyList({ specialties, total, selected, onSelect }: {
  specialties: ReturnType<typeof aggregateSmleSpecialties>;
  total: number;
  selected: string | null;
  onSelect: (specialty: string | null) => void;
}) {
  return (
    <section className="eq-smle-specialties" aria-label="التخصصات">
      <h3>التخصصات</h3>
      <div className="eq-smle-specialty-list">
        <button type="button" className="eq-smle-specialty-row" aria-pressed={selected === null}
          data-testid="smle-spec-all" onClick={() => onSelect(null)}>
          <span>كل التخصصات</span><span className="eq-smle-count">{total}</span>
        </button>
        {specialties.map(({ name, count, average }) => (
          <button key={name} type="button" className="eq-smle-specialty-row" aria-pressed={selected === name}
            data-testid={`smle-spec-${name}`} onClick={() => onSelect(name)}>
            <bdi className="eq-smle-specialty-name">{name}</bdi>
            <span className="eq-smle-specialty-totals">
              {average !== null && <bdi className="eq-smle-specialty-average"
                data-tone={average < 75 ? 'danger' : average < 88 ? 'warning' : 'success'}>{average}%</bdi>}
              <span className="eq-smle-count">{count}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

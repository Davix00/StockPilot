import { Bone } from './Skeleton.tsx'

/** The figures at the top of a page. One that is undefined is still loading. */
export const Figures = ({ items }: { items: readonly (readonly [label: string, value: string | number | undefined])[] }) => (
  <dl className="figures">
    {items.map(([label, value]) => (
      <div key={label}>
        <dt>{label}</dt>
        <dd>{value ?? <Bone w={5} />}</dd>
      </div>
    ))}
  </dl>
)

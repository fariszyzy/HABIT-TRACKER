import { Flag } from 'lucide-react';
import { resolveHabitIcon } from '../../utils/habitIcons';
import type { ImpactTile } from '../../utils/yearAnalytics';
import { habitColorStyle } from './habitColorStyle';

export function ImpactTiles({ tiles }: { tiles: ImpactTile[] }) {
  return <div className="eq-tl-impact" aria-label="أثر العادات في العام">
    {tiles.map(tile => {
      const Icon = tile.kind === 'habit' ? resolveHabitIcon(tile.habit.icon, tile.habit.habitType) : Flag;
      return <div className="eq-tl-impact-tile" key={tile.kind === 'habit' ? tile.habit.id : 'challenges'}>
        <span className="eq-tl-impact-icon" data-habit={tile.kind === 'habit'} style={tile.kind === 'habit'
          ? habitColorStyle(tile.habit.color) : undefined}><Icon size={15} aria-hidden="true" /></span>
        <div><strong>{tile.count}</strong><small>{tile.kind === 'habit'
          ? <><bdi dir="auto">{tile.habit.title}</bdi> · مرات الإنجاز</> : 'تحديات منتهية'}</small></div>
      </div>;
    })}
  </div>;
}

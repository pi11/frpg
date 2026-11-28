import type { Catalog } from '../content/catalog';
import type { LandmarkChoice } from '../content/schemas';
import { plural } from './runReport';

/** What one choice card says: price, threat, the guaranteed part and the reward range. */
export interface ChoiceCard {
  id: LandmarkChoice['id'];
  title: string;
  description: string;
  lines: string[];
  /** Why the card cannot be taken now (not enough caps); null when it can. */
  disabled: string | null;
}

function seconds(ms: number): string {
  return String(Math.round(ms / 100) / 10).replace('.', ',');
}

/** True when a chest pickup has a per-run limit of upgrades and the run has used it up. */
export function chestSpent(pickup: Catalog['pickups'][string] | undefined, opened: number): boolean {
  if (pickup?.effect.type !== 'chest') return false;
  const { itemsPerRun } = pickup.effect.params as { itemsPerRun?: number };
  return itemsPerRun !== undefined && opened >= itemsPerRun;
}

/** `opened` tells how many chests of a pickup the run opened, for chests with a limit. */
export function choiceCard(choice: LandmarkChoice, caps: number, pickups: Catalog['pickups'],
  opened: (pickupId: string) => number = () => 0): ChoiceCard {
  const [low, high] = choice.rolls;
  const range = low === high ? String(low) : `${low}–${high}`;
  const extra = choice.guaranteed.map((id) => {
    const name = (pickups[id]?.name ?? id).toLowerCase();
    return chestSpent(pickups[id], opened(id)) ? `${name} (только монеты)` : name;
  });
  const enemies = (count: number): string => `${count} ${plural(count, 'враг', 'врага', 'врагов')}`;
  const lines = [
    choice.caps ? `Цена: ${choice.caps} монет` : 'Бесплатно',
    choice.ambush
      ? choice.ambush.when === 'choose'
        ? `Засада: ${enemies(choice.ambush.count)} сразу`
        : `Засада после награды: ${enemies(choice.ambush.count)}`
      : 'Без боя',
    choice.holdMs > 0 ? `Держать круг ${seconds(choice.holdMs)}\u00a0с` : 'Награда сразу',
    `Награда: ${range} ${plural(high, 'случайный', 'случайных', 'случайных')}${extra.length ? ` + ${extra.join(', ')}` : ''}`,
  ];
  return {
    id: choice.id, title: choice.title, description: choice.description, lines,
    disabled: choice.caps > caps ? `Не хватает монет: есть ${caps} из ${choice.caps}` : null,
  };
}

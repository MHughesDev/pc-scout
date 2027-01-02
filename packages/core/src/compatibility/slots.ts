import type { CompatibilityField, CompatibilityStatus } from './index.js';

type Width = 1 | 2 | 4 | 8 | 16 | 32;
type Proof = Omit<CompatibilityField, 'field' | 'value'>;
export interface BoardSlots {
  board: string;
  revision: string;
  cpu: string;
  proof: Proof;
  // Physical position numbers are shared across cards and their cooler overhang.
  slots: {
    id: string; position: number; connector?: Width; electrical?: Width; generation?: number;
    // [] explicitly declares no sharing or disabled ports for this configuration.
    laneGroups?: string[]; disables?: string[];
    // Active configuration, not the list of all selectable BIOS settings.
    split?: Width[];
  }[];
  occupied: { id: string; resources: string[]; disables: string[] }[];
}

export interface CardPlacement {
  id: string; slot: string; part: string; scope: 'board' | 'chip'; proof: Proof;
  category: 'gpu' | 'controller_card' | 'networking';
  connector?: Width; lanes?: Width; generation?: number; positions?: number; split?: Width[];
  controller?: { required: string; selected?: string };
  network?: { required: string; available?: string; requiresTransceiver: boolean; transceiver?: string };
}
export interface SlotCheck {
  id: string; resource: string; reason: string; status: CompatibilityStatus;
}
const known = (s: string | undefined) => !!s?.trim() && !/^(unknown|any|n\/a|none|\?+|\*)$/i.test(s.trim());
const width = (v?: number) => [1,2,4,8,16,32].includes(Number(v)) && Number.isInteger(v);
const generation = (v?: number) => Number.isInteger(v) && v! >= 1 && v! <= 7;
function valid(p: Proof) {
  return p && !p.conflict && Number.isSafeInteger(p.verifiedMs) && p.verifiedMs > 0 &&
    p.confidence > 0 && p.confidence <= 1 && known(p.license) &&
    (p.source === 'user' || /^https:\/\/[^@?#\s]+$/.test(p.source));
}

// Invalidate a board map on a CPU or revision change. A slot with a physical
// x16 connector can have a separate, smaller electrical width.
export function inspectSlot(board: BoardSlots, target: Pick<BoardSlots, 'board' | 'revision' | 'cpu'>, card: CardPlacement) {
  const checks: SlotCheck[] = [];
  const check = (resource: string, reason: string, result?: boolean) => checks.push({
    id: card.id, resource, reason, status: result == null ? 'unknown' : result ? 'compatible' : 'incompatible',
  });
  const matches = board.slots.filter(s => s.id === card.slot);
  const slot = matches[0];
  if (!valid(board.proof) || !valid(card.proof) || !known(card.part) || card.scope !== 'board' ||
      !known(card.slot) || !known(card.id) || matches.length !== 1 || !slot ||
      !Number.isSafeInteger(slot.position) || slot.position < 1 ||
      /(?:^|[.-])x+$|[*?]/i.test(board.revision) ||
      !(['board','revision','cpu'] as const).every(k => known(target[k]) && board[k] === target[k])) {
    check('scope', 'Need exact board, revision, processor and card-level evidence.');
    return { checks, slot: undefined };
  }
  function capacity(key: string, required: number | undefined, available: number | undefined, test = width) {
    check(key, 'Requested ' + (required ?? '?') + ', available ' + (available ?? '?'),
      test(required) && test(available) ? required! <= available! : undefined);
  }
  capacity('connector', card.connector, slot.connector);
  capacity('lanes', card.lanes, slot.electrical);
  capacity('generation', card.generation, slot.generation, generation);
  if (slot.electrical! > slot.connector! || card.lanes! > card.connector!) check('width', 'Contradictory PCIe widths.');
  return { checks, slot };
}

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

export function assessSlots(board: BoardSlots, target: Pick<BoardSlots, 'board' | 'revision' | 'cpu'>,
  cards: CardPlacement[]) {
  const checks: SlotCheck[] = [];
  const used = new Map<string, string[]>(), disabled = new Map<string, string[]>();
  const claim = (map: Map<string,string[]>, resource: string, id: string) => {
    if (!map.has(resource)) map.set(resource, []);
    map.get(resource)!.push(id);
  };
  if (!cards.length || cards.length > 64 || board.occupied.length > 256 || board.slots.length > 128) {
    throw Error('Expected one bounded expansion layout');
  }
  const ids = [...cards, ...board.occupied].map(item => item.id);
  if (!ids.every(known) || new Set(ids).size !== ids.length) throw Error('Ambiguous installation IDs');
  for (const item of board.occupied) {
    if (!item.resources.length || !item.resources.every(known) || !item.disables.every(known)) {
      throw Error('Ambiguous occupied resources');
    }
    for (const resource of item.resources) claim(used, resource, item.id);
    for (const resource of item.disables) claim(disabled, resource, item.id);
  }
  for (const card of cards) {
    const result = inspectSlot(board, target, card);
    checks.push(...result.checks);
    const slot = result.slot;
    if (!slot) continue;
    const check = (resource: string, reason: string, ok?: boolean) => checks.push({
      id: card.id, resource, reason, status: ok == null ? 'unknown' : ok ? 'compatible' : 'incompatible',
    });
    claim(used, 'slot:' + slot.id, card.id);
    if (card.positions && Number.isSafeInteger(card.positions) && card.positions >= 1 && card.positions <= 16) {
      for (let i = 0; i < card.positions; i++) claim(used, 'position:' + (slot.position + i), card.id);
    } else check('positions', 'Missing occupied slot width.');
    if (!slot.laneGroups?.every(known) || !slot.disables?.every(known)) check('sharing', 'Missing sharing map.');
    else {
      for (const group of slot.laneGroups) claim(used, 'lane:' + group, card.id);
      for (const resource of slot.disables) claim(disabled, resource, card.id);
    }
    if (card.split || slot.split) {
      const validSplit = (v?: Width[], total?: Width) => v && v.length > 0 && v.every(width) &&
        v.reduce<number>((sum,n) => sum + n, 0) === total;
      check('split', 'Required ' + (card.split?.join('+') ?? '?') + ', selected ' + (slot.split?.join('+') ?? '?'),
        validSplit(card.split, card.lanes) && validSplit(slot.split, slot.electrical)
          ? card.split!.join() === slot.split!.join() : undefined);
    }
    const pair = (label: string, a?: string, b?: string) =>
      check(label, 'Required ' + (a ?? '?') + ', selected ' + (b ?? '?'), known(a) && known(b) ? a === b : undefined);
    if (card.category === 'controller_card') pair('controller', card.controller?.required, card.controller?.selected);
    if (card.category === 'networking') {
      const n = card.network;
      pair('media', n?.required, n?.available);
      if (n?.requiresTransceiver !== false) pair('transceiver', n?.required, n?.transceiver);
    }
  }
  for (const [resource, owners] of used) {
    const blocked = disabled.get(resource) ?? [];
    for (const id of owners) {
      const conflict = owners.length > 1 || blocked.length > 0;
      checks.push({ id, resource, status: conflict ? 'incompatible' : 'compatible',
        reason: 'Requested by ' + owners.join(', ') + (blocked.length ? '. Disabled by ' + blocked.join(', ') : '') });
    }
  }
  const status: CompatibilityStatus = checks.some(c => c.status === 'incompatible') ? 'incompatible' :
    checks.some(c => c.status === 'unknown') ? 'unknown' : 'compatible';
  const resources = [...new Set([...used.keys(), ...disabled.keys()])].sort().map(resource => {
    const consumers = used.get(resource) ?? [];
    const blockedBy = disabled.get(resource) ?? [];
    return { resource, consumers, blockedBy, allocatedTo: !blockedBy.length && consumers.length === 1
      && status === 'compatible' ? consumers[0] : null };
  });
  return { status, checks, resources, proof: board.proof,
    cards: cards.map(({id, part, category, proof}) => ({ id, part, category, proof })),
    blocked: resources.filter(item => item.blockedBy.length || item.consumers.length > 1).length,
    unresolved: checks.filter(c => c.status === 'unknown').map(c => ({ id: c.id, resource: c.resource })) };
}

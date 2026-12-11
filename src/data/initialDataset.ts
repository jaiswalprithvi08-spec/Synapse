import {
  BufferProfile,
  PickupOrder,
  ScheduledDelivery,
  Shop,
  ShopId,
  TransferQuote,
  Warehouse,
} from '../types/supplyChain';

export const SCENARIO_META = {
  name: 'Seven Days Without a Supplier',
  start: '2027-03-25',
  days: 7,
  product: 'USB-C cable · 1 m',
  supplier: 'Central Cable Supply',
  budget: 1200,
};

export const DEFAULT_RECOVERY_BUDGET = SCENARIO_META.budget;

// Base epoch: 2027-03-25T00:00Z
const START_UTC_MS = Date.UTC(2027, 2, 25, 0, 0, 0);

export function isoToMinutesFromStart(iso: string): number {
  const [datePart, timePart] = iso.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = timePart.split(':').map(Number);
  const targetMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  return Math.round((targetMs - START_UTC_MS) / 60000);
}

export function formatMinutesToDateTime(totalMinutes: number): string {
  const date = new Date(START_UTC_MS + totalMinutes * 60000);
  const day = date.getUTCDate();
  const monthNames = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const month = monthNames[date.getUTCMonth()];
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${hh}:${mm}`;
}

export function formatShortTime(totalMinutes: number): string {
  const date = new Date(START_UTC_MS + totalMinutes * 60000);
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatINR(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export function getSafetyBufferUnits(profile: BufferProfile): number {
  return profile === 'saturday' ? 2 : 0;
}

export const INITIAL_SHOPS: Record<ShopId, Shop> = {
  rau: {
    id: 'rau',
    name: 'Rau shop',
    openingStock: 10,
  },
  vijay: {
    id: 'vijay',
    name: 'Vijay Nagar shop',
    openingStock: 10,
  },
};

export const INITIAL_WAREHOUSE: Warehouse = {
  id: 'depot',
  name: 'Indore warehouse',
  stock: 14,
};

export const INITIAL_SCHEDULED_DELIVERIES: ScheduledDelivery[] = [
  {
    id: 'PO-461',
    supplierName: 'Central Cable Supply',
    shopId: 'rau',
    units: 24,
    dispatchMinutes: isoToMinutesFromStart('2027-03-25T08:00'),
    etaMinutes: isoToMinutesFromStart('2027-03-25T11:00'),
    status: 'scheduled',
  },
  {
    id: 'PO-462',
    supplierName: 'Central Cable Supply',
    shopId: 'vijay',
    units: 12,
    dispatchMinutes: isoToMinutesFromStart('2027-03-26T08:00'),
    etaMinutes: isoToMinutesFromStart('2027-03-26T11:00'),
    status: 'scheduled',
  },
];

export const INITIAL_PICKUP_ORDERS: PickupOrder[] = [
  {
    id: 'PU-214',
    shopId: 'rau',
    units: 8,
    deadlineMinutes: isoToMinutesFromStart('2027-03-25T17:00'),
    isVip: false,
  },
  {
    id: 'PU-215',
    shopId: 'vijay',
    units: 6,
    deadlineMinutes: isoToMinutesFromStart('2027-03-25T18:00'),
    isVip: false,
  },
  {
    id: 'PU-216',
    shopId: 'rau',
    units: 8,
    deadlineMinutes: isoToMinutesFromStart('2027-03-26T12:00'),
    isVip: true, // Default priority commitment so Plan B protects critical orders while minimizing cost
  },
  {
    id: 'PU-217',
    shopId: 'vijay',
    units: 4,
    deadlineMinutes: isoToMinutesFromStart('2027-03-26T16:00'),
    isVip: false,
  },
  {
    id: 'PU-218',
    shopId: 'rau',
    units: 10,
    deadlineMinutes: isoToMinutesFromStart('2027-03-27T12:00'),
    isVip: false,
  },
  {
    id: 'PU-219',
    shopId: 'vijay',
    units: 8,
    deadlineMinutes: isoToMinutesFromStart('2027-03-27T16:00'),
    isVip: false,
  },
];

export const INITIAL_QUOTES: TransferQuote[] = [
  {
    id: 'Q-17',
    kind: 'warehouse transfer',
    sourceId: 'depot',
    sourceName: 'Indore warehouse',
    destinations: ['rau', 'vijay'],
    capacity: 14,
    baseEtaMinutes: isoToMinutesFromStart('2027-03-26T10:00'),
    costPerUnit: 20,
  },
  {
    id: 'Q-22',
    kind: 'backup supplier',
    sourceId: 'Palasia Electrical Wholesale',
    sourceName: 'Palasia Electrical Wholesale',
    destinations: ['rau', 'vijay'],
    capacity: 24,
    baseEtaMinutes: isoToMinutesFromStart('2027-03-26T10:00'),
    costPerUnit: 40,
    dispatchFee: 150,
  },
];

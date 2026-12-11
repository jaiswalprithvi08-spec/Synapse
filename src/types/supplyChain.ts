export type ShopId = 'rau' | 'vijay';
export type LocationId = ShopId | 'depot';
export type QuoteId = 'Q-17' | 'Q-22';
export type BufferProfile = 'exact' | 'saturday';

export type OrderStatus = 'COVERED' | 'SAVED' | 'AT_RISK' | 'DELAYED';

export interface Shop {
  id: ShopId;
  name: string;
  openingStock: number;
}

export interface Warehouse {
  id: 'depot';
  name: string;
  stock: number;
}

export interface ScheduledDelivery {
  id: string;
  supplierName: string;
  shopId: ShopId;
  units: number;
  dispatchMinutes: number;
  etaMinutes: number;
  status: 'scheduled';
}

export interface PickupOrder {
  id: string;
  shopId: ShopId;
  units: number;
  deadlineMinutes: number; // minutes from 2027-03-25T00:00
  isVip: boolean;
}

export interface TransferQuote {
  id: QuoteId;
  kind: 'warehouse transfer' | 'backup supplier';
  sourceId: 'depot' | string;
  sourceName: string;
  destinations: ShopId[];
  capacity: number;
  baseEtaMinutes: number;
  costPerUnit: number;
  dispatchFee?: number;
}

export interface TransferLeg {
  id: string;
  quoteId: QuoteId;
  kind: 'warehouse transfer' | 'backup supplier';
  sourceName: string;
  shopId: ShopId;
  units: number;
  costPerUnit: number;
  dispatchFee?: number;
  totalCost: number;
  etaMinutes: number;
  targetOrderId: string;
}

export interface TimelineOrderResult {
  order: PickupOrder;
  status: OrderStatus;
  openingAvailableBefore: number;
  inboundArrivedBeforeDeadline: number;
  availableAtDeadline: number;
  coveredUnits: number;
  shortfall: number;
  stockAfterOrder: number;
  savedByTransferIds: string[];
  suggestedRescheduleMinutes: number | null;
  rescheduleReason: string | null;
}

export interface ProjectionSummary {
  timeline: TimelineOrderResult[];
  coveredCount: number;
  savedCount: number;
  atRiskCount: number;
  delayedCount: number;
  onTimeTotal: number;
  totalOrders: number;
  vipsOnTime: number;
  vipsTotal: number;
  unitsCovered: number;
  unitsShortfall: number;
  finalRemainingStock: Record<ShopId, number>;
}

export interface RecoveryPlan {
  id: 'A' | 'B';
  title: string;
  subtitle: string;
  transfers: TransferLeg[];
  totalCost: number;
  remainingBudget: number;
  pickupsSaved: number;
  totalOnTime: number;
  pickupsDelayed: number;
  vipsCovered: number;
  vipsTotal: number;
  unitsRescued: number;
  tradeoffExplanation: string;
  projectedTimeline: TimelineOrderResult[];
  isFeasibleForAllVips: boolean;
}

export interface DispatchSlipItem {
  id: string;
  quoteId: QuoteId;
  kind: 'warehouse transfer' | 'backup supplier';
  sourceName: string;
  shopId: ShopId;
  shopName: string;
  units: number;
  etaMinutes: number;
  costPerUnit: number;
  dispatchFee?: number;
  totalCost: number;
}

export interface ShopReceivingItem {
  orderId: string;
  shopId: ShopId;
  units: number;
  deadlineMinutes: number;
  isVip: boolean;
  status: 'COVERED' | 'SAVED';
  fulfillmentSource: string;
}

export interface CustomerCallItem {
  orderId: string;
  shopId: ShopId;
  shopName: string;
  orderedUnits: number;
  shortfall: number;
  originalDeadlineMinutes: number;
  suggestedRescheduleMinutes: number;
  rescheduleReason: string;
  isVip: boolean;
}

export interface StaffHandoffSlips {
  dispatchSlips: DispatchSlipItem[];
  receivingByShop: Record<ShopId, ShopReceivingItem[]>;
  customerCallList: CustomerCallItem[];
}

import { useCallback, useMemo, useState } from 'react';
import {
  Bot,
  LayoutDashboard,
  Lock,
  RotateCcw,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import {
  DEFAULT_RECOVERY_BUDGET,
  INITIAL_PICKUP_ORDERS,
  INITIAL_QUOTES,
  INITIAL_SCHEDULED_DELIVERIES,
  INITIAL_SHOPS,
  INITIAL_WAREHOUSE,
} from './data/initialDataset';
import {
  buildStaffHandoffSlips,
  generateCompetingPlans,
  runChronologicalProjection,
} from './engine/simulationEngine';
import {
  BufferProfile,
  PickupOrder,
  RecoveryPlan,
  TransferLeg,
  TransferQuote,
  Warehouse,
} from './types/supplyChain';
import {
  AiAnalysisSnapshot,
  downloadIncidentReportXlsx,
} from './utils/reportGenerator';
import { TerminalAuthGate } from './components/TerminalAuthGate';
import { MainOpsZone } from './components/MainOpsZone';
import { AiAgentAdvisor } from './components/AiAgentAdvisor';
import { StaffActionSlips } from './components/StaffActionSlips';

type DashboardTab = 'ops' | 'ai';

export default function App() {
  const [activeTab, setActiveTab] = useState<DashboardTab>('ops');
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(
    () => sessionStorage.getItem('sto_soc_auth') === 'true'
  );
  const [disruptionActive, setDisruptionActive] = useState<boolean>(false);
  const [bufferProfile, setBufferProfile] = useState<BufferProfile>('exact');
  const [orders, setOrders] = useState<PickupOrder[]>(() =>
    INITIAL_PICKUP_ORDERS.map((o) => ({ ...o }))
  );
  const [recoveryBudget, setRecoveryBudget] = useState<number>(
    DEFAULT_RECOVERY_BUDGET
  );
  const [backupVanDelayMinutes, setBackupVanDelayMinutes] = useState<number>(0);
  const [approvedTransfers, setApprovedTransfers] = useState<TransferLeg[]>([]);
  const [approvedPlanId, setApprovedPlanId] = useState<'A' | 'B' | null>(null);
  const [aiBriefingStatus, setAiBriefingStatus] = useState<{
    loading: boolean;
    ready: boolean;
  }>({ loading: false, ready: false });
  const [latestAiSnapshot, setLatestAiSnapshot] = useState<AiAnalysisSnapshot>({
    source: 'RULE_BASED_FALLBACK',
    riskAssessment: '',
    recommendedAction: '',
    customerCommsDrafts: [],
  });

  const handleLockTerminal = () => {
    sessionStorage.removeItem('sto_soc_auth');
    sessionStorage.removeItem('sto_soc_operator');
    setIsAuthenticated(false);
  };

  const handleToggleDisruption = () => {
    if (disruptionActive) {
      setDisruptionActive(false);
      setBufferProfile('exact');
      setOrders(INITIAL_PICKUP_ORDERS.map((o) => ({ ...o })));
      setRecoveryBudget(DEFAULT_RECOVERY_BUDGET);
      setBackupVanDelayMinutes(0);
      setApprovedTransfers([]);
      setApprovedPlanId(null);
    } else {
      setApprovedTransfers([]);
      setApprovedPlanId(null);
      setDisruptionActive(true);
    }
  };

  const handleChangeBufferProfile = (profile: BufferProfile) => {
    setApprovedTransfers([]);
    setApprovedPlanId(null);
    setBufferProfile(profile);
  };

  const handleToggleVip = (orderId: string) => {
    if (approvedPlanId !== null) return;
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, isVip: !o.isVip } : o))
    );
  };

  const handleUpdateDeadline = (orderId: string, deadlineMinutes: number) => {
    if (approvedPlanId !== null) return;
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, deadlineMinutes } : o))
    );
  };

  const { remainingWarehouse, remainingQuotes, remainingBudget, approvedCost } =
    useMemo(() => {
      let depotStock = INITIAL_WAREHOUSE.stock;
      const quoteUsage: Record<string, number> = {};
      let spent = 0;

      for (const tr of approvedTransfers) {
        if (tr.kind === 'warehouse transfer') {
          depotStock = Math.max(0, depotStock - tr.units);
        }
        quoteUsage[tr.quoteId] = (quoteUsage[tr.quoteId] ?? 0) + tr.units;
        spent += tr.totalCost;
      }

      const warehouseLeft: Warehouse = {
        ...INITIAL_WAREHOUSE,
        stock: depotStock,
      };

      const quotesLeft: TransferQuote[] = INITIAL_QUOTES.map((q) => ({
        ...q,
        capacity: Math.max(0, q.capacity - (quoteUsage[q.id] ?? 0)),
      }));

      return {
        remainingWarehouse: warehouseLeft,
        remainingQuotes: quotesLeft,
        remainingBudget: Math.max(0, recoveryBudget - spent),
        approvedCost: spent,
      };
    }, [approvedTransfers, recoveryBudget]);

  const projection = useMemo(() => {
    return runChronologicalProjection({
      shops: INITIAL_SHOPS,
      bufferProfile,
      orders,
      scheduledDeliveries: INITIAL_SCHEDULED_DELIVERIES,
      disruptionActive,
      approvedTransfers,
      quotes: remainingQuotes,
      warehouse: remainingWarehouse,
      backupVanDelayMinutes,
      hasApprovedPlan: approvedPlanId !== null,
    });
  }, [
    bufferProfile,
    orders,
    disruptionActive,
    approvedTransfers,
    remainingQuotes,
    remainingWarehouse,
    backupVanDelayMinutes,
    approvedPlanId,
  ]);

  const { planA, planB } = useMemo(() => {
    return generateCompetingPlans({
      shops: INITIAL_SHOPS,
      bufferProfile,
      orders,
      scheduledDeliveries: INITIAL_SCHEDULED_DELIVERIES,
      disruptionActive,
      existingApprovedTransfers: approvedTransfers,
      remainingWarehouse,
      remainingQuotes,
      remainingBudget,
      backupVanDelayMinutes,
    });
  }, [
    bufferProfile,
    orders,
    disruptionActive,
    approvedTransfers,
    remainingWarehouse,
    remainingQuotes,
    remainingBudget,
    backupVanDelayMinutes,
  ]);

  const comparisonPlans = useMemo(() => {
    if (approvedPlanId === null) {
      return { planA, planB };
    }
    return generateCompetingPlans({
      shops: INITIAL_SHOPS,
      bufferProfile,
      orders,
      scheduledDeliveries: INITIAL_SCHEDULED_DELIVERIES,
      disruptionActive,
      existingApprovedTransfers: [],
      remainingWarehouse: INITIAL_WAREHOUSE,
      remainingQuotes: INITIAL_QUOTES,
      remainingBudget: recoveryBudget,
      backupVanDelayMinutes,
    });
  }, [
    approvedPlanId,
    backupVanDelayMinutes,
    bufferProfile,
    disruptionActive,
    orders,
    planA,
    planB,
    recoveryBudget,
  ]);

  const fullPlanACost = comparisonPlans.planA.totalCost;

  const staffSlips = useMemo(() => {
    return buildStaffHandoffSlips({
      approvedTransfers,
      projection,
      shops: INITIAL_SHOPS,
    });
  }, [approvedTransfers, projection]);

  const handleApprovePlan = (plan: RecoveryPlan) => {
    setApprovedTransfers(plan.transfers);
    setApprovedPlanId(plan.id);
  };

  const handleRevertPlan = () => {
    setApprovedTransfers([]);
    setApprovedPlanId(null);
  };

  const handleDownloadReport = useCallback(() => {
    const operatorId =
      sessionStorage.getItem('sto_soc_operator') ?? 'OPS-INDORE-01';
    downloadIncidentReportXlsx({
      operatorId,
      disruptionActive,
      bufferProfile,
      recoveryBudget,
      backupVanDelayMinutes,
      shops: INITIAL_SHOPS,
      remainingWarehouse,
      projection,
      approvedPlanId,
      approvedTransfers,
      approvedCost,
      planA: comparisonPlans.planA,
      planB: comparisonPlans.planB,
      staffSlips,
      aiAnalysis: latestAiSnapshot,
    });
  }, [
    approvedCost,
    approvedPlanId,
    approvedTransfers,
    backupVanDelayMinutes,
    bufferProfile,
    comparisonPlans.planA,
    comparisonPlans.planB,
    disruptionActive,
    latestAiSnapshot,
    projection,
    recoveryBudget,
    remainingWarehouse,
    staffSlips,
  ]);

  if (!isAuthenticated) {
    return <TerminalAuthGate onAuthenticated={() => setIsAuthenticated(true)} />;
  }

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100">
      {/* Top Command Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#0F1623]/95 backdrop-blur no-print">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-2.5 shrink-0">
            <Terminal className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="font-mono text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap">
              SAVE THE ORDERS // OPS TERMINAL
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* 1-Click 7-Day Supplier Shutdown / Restore Supply Chain Toggle */}
            <button
              type="button"
              onClick={handleToggleDisruption}
              className={`inline-flex items-center gap-1.5 rounded border px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                disruptionActive
                  ? 'border-emerald-500/50 bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'border-rose-500/60 bg-rose-600 text-white hover:bg-rose-500'
              }`}
            >
              {disruptionActive ? (
                <>
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>[RESTORE SUPPLY CHAIN]</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>[TRIGGER 7-DAY SUPPLIER SHUTDOWN]</span>
                </>
              )}
            </button>

            {/* Buffer Mode Toggle */}
            <div
              role="group"
              aria-label="Buffer mode toggle"
              className="inline-flex items-center rounded border border-slate-700 bg-[#090D16] p-0.5 font-mono text-[11px]"
            >
              <button
                type="button"
                onClick={() => handleChangeBufferProfile('exact')}
                className={`rounded px-2.5 py-1 whitespace-nowrap cursor-pointer ${
                  bufferProfile === 'exact'
                    ? 'bg-slate-800 font-semibold text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                EXACT STOCK
              </button>
              <button
                type="button"
                onClick={() => handleChangeBufferProfile('saturday')}
                className={`rounded px-2.5 py-1 whitespace-nowrap cursor-pointer ${
                  bufferProfile === 'saturday'
                    ? 'bg-slate-800 font-semibold text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                SATURDAY RESERVE -2u
              </button>
            </div>

            {/* Lock Terminal */}
            <button
              type="button"
              onClick={handleLockTerminal}
              className="inline-flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-mono text-xs font-semibold text-amber-300 hover:bg-amber-500/20 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>[LOCK TERMINAL]</span>
            </button>
          </div>
        </div>
      </header>

      {/* 2-Tab Navigation Bar */}
      <nav
        aria-label="Dashboard views"
        className="border-b border-slate-800 bg-[#0B111C] no-print"
      >
        <div
          role="tablist"
          aria-label="Primary workspace tabs"
          className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-6 py-3"
        >
          <button
            type="button"
            role="tab"
            id="tab-ops-board"
            aria-selected={activeTab === 'ops'}
            aria-controls="panel-ops-board"
            onClick={() => setActiveTab('ops')}
            className={`inline-flex items-center gap-2 rounded border px-4 py-2 font-mono text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'ops'
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-800 bg-[#090D16] text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <LayoutDashboard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>[01 // OPS &amp; RECOVERY BOARD]</span>
          </button>

          <button
            type="button"
            role="tab"
            id="tab-ai-briefing"
            aria-selected={activeTab === 'ai'}
            aria-controls="panel-ai-briefing"
            onClick={() => setActiveTab('ai')}
            className={`inline-flex items-center gap-2 rounded border px-4 py-2 font-mono text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'ai'
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-800 bg-[#090D16] text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>[02 // AI AGENT BRIEFING]</span>
            {disruptionActive && (aiBriefingStatus.loading || aiBriefingStatus.ready) && (
              <span
                className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-amber-400"
                title={
                  aiBriefingStatus.loading
                    ? 'AI briefing updating for shutdown'
                    : 'Fresh AI briefing ready for active shutdown'
                }
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-amber-400 animate-pulse"
                />
                <span>[!]</span>
              </span>
            )}
          </button>
        </div>
      </nav>

      {/* Main Workspace */}
      <main className="mx-auto max-w-7xl px-6 py-8">
        {/* Tab 1: Operational View + Staff Handoff Slips */}
        <div
          id="panel-ops-board"
          role="tabpanel"
          aria-labelledby="tab-ops-board"
          className={activeTab === 'ops' ? 'space-y-8' : 'hidden'}
        >
          <MainOpsZone
            shops={INITIAL_SHOPS}
            orders={orders}
            scheduledDeliveries={INITIAL_SCHEDULED_DELIVERIES}
            remainingWarehouse={remainingWarehouse}
            remainingQuotes={remainingQuotes}
            disruptionActive={disruptionActive}
            bufferProfile={bufferProfile}
            recoveryBudget={recoveryBudget}
            onChangeRecoveryBudget={setRecoveryBudget}
            backupVanDelayMinutes={backupVanDelayMinutes}
            onChangeBackupVanDelay={setBackupVanDelayMinutes}
            onToggleVip={handleToggleVip}
            onUpdateDeadline={handleUpdateDeadline}
            projection={projection}
            planA={planA}
            planB={planB}
            approvedPlanId={approvedPlanId}
            approvedTransfers={approvedTransfers}
            approvedCost={approvedCost}
            remainingBudget={remainingBudget}
            onApprovePlan={handleApprovePlan}
            onRevertPlan={handleRevertPlan}
            onDownloadReport={handleDownloadReport}
          />

          <StaffActionSlips
            slips={staffSlips}
            shops={INITIAL_SHOPS}
            approvedPlanId={approvedPlanId}
            disruptionActive={disruptionActive}
          />
        </div>

        {/* Tab 2: Dedicated Full-Width AI Agent Briefing */}
        <div
          id="panel-ai-briefing"
          role="tabpanel"
          aria-labelledby="tab-ai-briefing"
          className={activeTab === 'ai' ? 'block' : 'hidden'}
        >
          <AiAgentAdvisor
            shops={INITIAL_SHOPS}
            remainingWarehouse={remainingWarehouse}
            disruptionActive={disruptionActive}
            bufferProfile={bufferProfile}
            recoveryBudget={recoveryBudget}
            backupVanDelayMinutes={backupVanDelayMinutes}
            projection={projection}
            planA={planA}
            planB={planB}
            approvedPlanId={approvedPlanId}
            approvedTransfers={approvedTransfers}
            approvedCost={approvedCost}
            fullPlanACost={fullPlanACost}
            onAnalysisChange={setLatestAiSnapshot}
            onStatusChange={setAiBriefingStatus}
            onDownloadReport={handleDownloadReport}
          />
        </div>
      </main>
    </div>
  );
}

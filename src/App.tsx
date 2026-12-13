import React, { useState } from 'react';
import { CheckCircle2, Info, AlertCircle } from 'lucide-react';
import { AccountsBillsView } from './components/AccountsBillsView';
import { BudgetFixedView } from './components/BudgetFixedView';
import { HomeView } from './components/HomeView';
import { ManualEntryModal } from './components/ManualEntryModal';
import { Navigation, NavTab } from './components/Navigation';
import { ScreenshotModal } from './components/ScreenshotModal';
import { SyncSettingsView } from './components/SyncSettingsView';
import { useHouseholdStore } from './hooks/useHouseholdStore';

export const App: React.FC = () => {
  const store = useHouseholdStore();
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [screenshotModalOpen, setScreenshotModalOpen] = useState(false);
  const [screenshotModalTab, setScreenshotModalTab] = useState<'screenshot' | 'email'>('screenshot');
  const [screenshotPreselectId, setScreenshotPreselectId] = useState<string | undefined>(
    undefined,
  );
  const [manualModal, setManualModal] = useState<{
    mode: 'balance' | 'card_bill';
    accountId: string;
    amount?: number;
    dueDate?: string;
  } | null>(null);

  const openScreenshot = (accountId?: string) => {
    setScreenshotPreselectId(accountId);
    setScreenshotModalTab('screenshot');
    setScreenshotModalOpen(true);
  };

  const openEmailImport = () => {
    setScreenshotPreselectId(undefined);
    setScreenshotModalTab('email');
    setScreenshotModalOpen(true);
  };

  return (
    <div className="app-shell">
      <Navigation
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenScreenshot={() => openScreenshot()}
        activeMember={store.prefs.activeMember}
        onChangeMember={store.setActiveMember}
        coupleNames={store.state.coupleNames}
        syncStatus={store.syncStatus}
      />

      <main className="main-area">
        {activeTab === 'home' && (
          <HomeView
            state={store.state}
            onOpenScreenshot={openScreenshot}
            onOpenManualModal={(mode, accountId, amount) =>
              setManualModal({ mode, accountId, amount })
            }
            onNavigate={setActiveTab}
            onApplyFixedCosts={(month) => store.applyMonthlyFixedCosts(month)}
          />
        )}

        {activeTab === 'accounts' && (
          <AccountsBillsView
            state={store.state}
            onOpenScreenshot={openScreenshot}
            onOpenEmailImport={openEmailImport}
            onOpenManualModal={(mode, accountId, amount, dueDate) =>
              setManualModal({ mode, accountId, amount, dueDate })
            }
            onMarkCardBillPaid={store.markCardBillPaid}
            onDeleteSnapshot={store.deleteSnapshot}
            onUpdateAccount={store.updateAccount}
            onAddInvestment={store.addInvestment}
            onUpdateInvestment={store.updateInvestment}
            onDeleteInvestment={store.deleteInvestment}
          />
        )}

        {activeTab === 'budget' && (
          <BudgetFixedView
            state={store.state}
            onAddTransaction={store.addTransaction}
            onDeleteTransaction={store.deleteTransaction}
            onApplyFixedCosts={(month) => store.applyMonthlyFixedCosts(month)}
            onAddFixedCost={store.addFixedCost}
            onUpdateFixedCost={store.updateFixedCost}
            onDeleteFixedCost={store.deleteFixedCost}
            onUpdateBudget={store.updateBudget}
            onOpenScreenshot={() => openScreenshot()}
            onOpenEmailImport={openEmailImport}
            onUpsertUtilityBill={store.upsertUtilityBill}
            onMarkUtilityBillPaid={store.markUtilityBillPaid}
            onDeleteUtilityBill={store.deleteUtilityBill}
          />
        )}

        {activeTab === 'sync' && (
          <SyncSettingsView
            state={store.state}
            prefs={store.prefs}
            syncStatus={store.syncStatus}
            syncError={store.syncError}
            onCreateSyncRoom={store.createSyncRoom}
            onJoinSyncRoom={store.joinSyncRoom}
            onDisconnectSync={store.disconnectSync}
            onSyncNow={() => store.pullAndMergeNow(false)}
            onSaveGeminiKey={store.setGeminiApiKey}
            onUpdateCoupleNames={store.updateCoupleNames}
            onUpdateAccount={store.updateAccount}
            onAddAccount={store.addAccount}
            onResetToDemo={store.resetToDemo}
            onResetToBlank={store.resetToBlank}
            onImportJson={store.importJsonState}
            onOpenEmailImport={openEmailImport}
            onShowToast={store.showToast}
          />
        )}
      </main>

      {screenshotModalOpen && (
        <ScreenshotModal
          key={screenshotModalTab}
          accounts={store.state.accounts}
          investments={store.state.investments ?? []}
          coupleNames={store.state.coupleNames}
          activeMember={store.prefs.activeMember}
          geminiApiKey={store.prefs.geminiApiKey}
          preselectedAccountId={screenshotPreselectId}
          initialTab={screenshotModalTab}
          onClose={() => setScreenshotModalOpen(false)}
          onApplyItems={store.applyBatchScreenshotResults}
          onOpenAiSettings={() => setActiveTab('sync')}
        />
      )}

      {manualModal && (
        <ManualEntryModal
          mode={manualModal.mode}
          accounts={store.state.accounts}
          initialAccountId={manualModal.accountId}
          initialAmount={manualModal.amount}
          initialDueDate={manualModal.dueDate}
          onClose={() => setManualModal(null)}
          onSubmitBalance={(accountId, balance, note) =>
            store.recordBalanceSnapshot({
              accountId,
              balance,
              source: 'manual',
              note,
            })
          }
          onSubmitCardBill={(accountId, amount, dueDate, note) =>
            store.upsertCardBill({
              accountId,
              amount,
              dueDate,
              source: 'manual',
              note,
            })
          }
        />
      )}

      {store.toast && (
        <div
          className={`toast ${store.toast.tone}`}
          role="status"
          onClick={store.dismissToast}
        >
          {store.toast.tone === 'error' ? (
            <AlertCircle size={16} />
          ) : store.toast.tone === 'info' ? (
            <Info size={16} />
          ) : (
            <CheckCircle2 size={16} />
          )}
          <span>{store.toast.message}</span>
        </div>
      )}
    </div>
  );
};

export default App;

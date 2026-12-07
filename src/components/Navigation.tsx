import React from 'react';
import {
  Camera,
  Cloud,
  CloudOff,
  Home,
  Landmark,
  PieChart,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { CoupleNames, MemberRole, SyncStatus } from '../types/kakeibo';

export type NavTab = 'home' | 'accounts' | 'budget' | 'sync';

interface NavigationProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenScreenshot: () => void;
  activeMember: MemberRole;
  onChangeMember: (member: MemberRole) => void;
  coupleNames: CoupleNames;
  syncStatus: SyncStatus;
}

function getSyncBadgeLabel(status: SyncStatus): { text: string; className: string } {
  switch (status) {
    case 'synced':
      return { text: '共有同期中', className: 'sync-badge synced' };
    case 'syncing':
    case 'connecting':
      return { text: '同期中…', className: 'sync-badge' };
    case 'offline':
      return { text: 'オフライン', className: 'sync-badge offline' };
    case 'error':
      return { text: '同期エラー', className: 'sync-badge error' };
    default:
      return { text: '端末保存', className: 'sync-badge' };
  }
}

export const Navigation: React.FC<NavigationProps> = ({
  activeTab,
  onSelectTab,
  onOpenScreenshot,
  activeMember,
  onChangeMember,
  coupleNames,
  syncStatus,
}) => {
  const syncInfo = getSyncBadgeLabel(syncStatus);

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'ホーム', icon: <Home size={18} /> },
    { id: 'accounts', label: '口座・引落', icon: <Landmark size={18} /> },
    { id: 'budget', label: '収支・固定費', icon: <PieChart size={18} /> },
    { id: 'sync', label: '同期・設定', icon: <Settings size={18} /> },
  ];

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="sidebar" aria-label="メインナビゲーション">
        <div>
          <div className="brand-row">
            <div className="brand-mark" aria-hidden="true">
              <Landmark size={18} />
            </div>
            <div>
              <h1 className="brand-title">ふたり家計</h1>
              <div className="brand-sub">夫婦で共有する口座・引落</div>
            </div>
          </div>

          <button
            id="desktop-open-screenshot-btn"
            type="button"
            className="btn btn-primary sidebar-cta"
            onClick={onOpenScreenshot}
          >
            <Camera size={17} />
            スクショから入力
          </button>

          <nav className="sidebar-nav">
            {navItems.map((item) => (
              <button
                key={item.id}
                id={`nav-desktop-${item.id}`}
                type="button"
                className={`sidebar-nav-btn ${activeTab === item.id ? 'active' : ''}`}
                onClick={() => onSelectTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-footer">
          <div>
            <div className="field-label" style={{ marginBottom: 6 }}>
              いま操作している人
            </div>
            <div className="member-pill-group" role="group" aria-label="操作メンバー切替">
              <button
                id="member-switch-husband-desktop"
                type="button"
                className={`member-pill ${activeMember === 'husband' ? 'active-husband' : ''}`}
                onClick={() => onChangeMember('husband')}
              >
                {coupleNames.husband}
              </button>
              <button
                id="member-switch-wife-desktop"
                type="button"
                className={`member-pill ${activeMember === 'wife' ? 'active-wife' : ''}`}
                onClick={() => onChangeMember('wife')}
              >
                {coupleNames.wife}
              </button>
            </div>
          </div>

          <button
            type="button"
            className={syncInfo.className}
            onClick={() => onSelectTab('sync')}
            title="共有・同期設定を開く"
            style={{ justifyContent: 'flex-start' }}
          >
            {syncStatus === 'synced' ? (
              <Cloud size={14} />
            ) : syncStatus === 'syncing' || syncStatus === 'connecting' ? (
              <RefreshCw size={14} />
            ) : (
              <CloudOff size={14} />
            )}
            <span>{syncInfo.text}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="mobile-header">
        <div className="brand-row">
          <div className="brand-mark" style={{ width: 30, height: 30 }} aria-hidden="true">
            <Landmark size={16} />
          </div>
          <span className="brand-title" style={{ fontSize: 16 }}>
            ふたり家計
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <div className="member-pill-group" role="group" aria-label="操作メンバー切替">
            <button
              id="member-switch-husband-mobile"
              type="button"
              className={`member-pill ${activeMember === 'husband' ? 'active-husband' : ''}`}
              onClick={() => onChangeMember('husband')}
            >
              {coupleNames.husband}
            </button>
            <button
              id="member-switch-wife-mobile"
              type="button"
              className={`member-pill ${activeMember === 'wife' ? 'active-wife' : ''}`}
              onClick={() => onChangeMember('wife')}
            >
              {coupleNames.wife}
            </button>
          </div>
          <button
            type="button"
            className={syncInfo.className}
            onClick={() => onSelectTab('sync')}
            aria-label={syncInfo.text}
          >
            <span className="sync-dot" />
            <span>{syncInfo.text}</span>
          </button>
        </div>
      </header>

      {/* Mobile Bottom Tab Bar with center Screenshot FAB */}
      <nav className="mobile-bottom-nav" aria-label="モバイルナビゲーション">
        <button
          id="nav-mobile-home"
          type="button"
          className={`mobile-nav-btn ${activeTab === 'home' ? 'active' : ''}`}
          onClick={() => onSelectTab('home')}
        >
          <Home size={20} />
          <span>ホーム</span>
        </button>

        <button
          id="nav-mobile-accounts"
          type="button"
          className={`mobile-nav-btn ${activeTab === 'accounts' ? 'active' : ''}`}
          onClick={() => onSelectTab('accounts')}
        >
          <Landmark size={20} />
          <span>口座・引落</span>
        </button>

        <div className="mobile-fab-wrap">
          <button
            id="mobile-open-screenshot-btn"
            type="button"
            className="mobile-fab-btn"
            onClick={onOpenScreenshot}
            aria-label="スクショから入力"
          >
            <Camera size={22} />
          </button>
          <span className="mobile-fab-label">スクショ</span>
        </div>

        <button
          id="nav-mobile-budget"
          type="button"
          className={`mobile-nav-btn ${activeTab === 'budget' ? 'active' : ''}`}
          onClick={() => onSelectTab('budget')}
        >
          <PieChart size={20} />
          <span>収支・固定費</span>
        </button>

        <button
          id="nav-mobile-sync"
          type="button"
          className={`mobile-nav-btn ${activeTab === 'sync' ? 'active' : ''}`}
          onClick={() => onSelectTab('sync')}
        >
          <Settings size={20} />
          <span>同期・設定</span>
        </button>
      </nav>
    </>
  );
};

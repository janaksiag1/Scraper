import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  MapPin,
  RefreshCw,
  Download,
  ChevronDown,
  Grid,
  List,
  ExternalLink,
  SlidersHorizontal,
  Plus,
  X,
  Check,
  Sparkles,
  ArrowLeftRight,
  Clock,
  AlertTriangle,
  PackageCheck,
  PackageX,
  TrendingUp,
  Layers,
  Settings2,
  Database,
} from 'lucide-react';
import { exportInventoryToCsv } from './utils/csvExport';
import VoipWidget from './components/VoipWidget';
import CustomerCallPage from './components/CustomerCallPage';

const CATEGORY_TABS = [
  { id: 'All', label: 'All' },
  { id: 'Woman', label: 'Woman' },
  { id: 'Man', label: 'Man' },
  { id: 'Kids', label: 'Kids' },
  { id: 'Undergarments & Lingerie', label: 'Undergarments' },
  { id: 'Makeup & Beauty', label: 'Makeup & Beauty' },
  { id: 'Perfumes & Fragrances', label: 'Perfumes' },
  { id: 'Shoes, Bags & Accessories', label: 'Shoes & Bags' },
  { id: 'Zara Home', label: 'Zara Home' },
];

const SIZE_FILTERS = ['All Sizes', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'One Size'];

const STATUS_BADGE_MAP = {
  IN_STOCK: {
    label: 'In Stock',
    pillClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-500',
  },
  LOW_STOCK: {
    label: 'Few Left',
    pillClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-500',
  },
  OUT_OF_STOCK: {
    label: 'Out of Stock',
    pillClass: 'bg-rose-50 text-rose-800 border-rose-200',
    dotClass: 'bg-rose-500',
  },
};

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

function getProxiedImageUrl(url) {
  if (!url) return '';
  if (url.startsWith('https://static.zara.net/')) {
    return `${API_BASE}/api/image-proxy?url=${encodeURIComponent(url)}`;
  }
  return url;
}

function formatCountdown(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatRelativeTime(iso) {
  if (!iso) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min${diffMin > 1 ? 's' : ''} ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(iso).toLocaleDateString('en-AE', { month: 'short', day: 'numeric' });
}

export default function App() {
  const urlParams = new URLSearchParams(window.location.search);
  const isStandaloneCallRoute =
    window.location.pathname.startsWith('/call') || urlParams.get('call') === '1';

  if (isStandaloneCallRoute) {
    return (
      <CustomerCallPage
        apiBase={API_BASE}
        room={urlParams.get('room') || 'mallquik-dubai-desk'}
      />
    );
  }

  return <DashboardApp />;
}

function DashboardApp() {
  const [stores, setStores] = useState([]);
  const [selectedStoreId, setSelectedStoreId] = useState('13521'); // Default: The Dubai Mall
  const [products, setProducts] = useState([]);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [syncType, setSyncType] = useState('Live Zara UAE Sync');
  const [firebaseProjectId, setFirebaseProjectId] = useState('device-streaming-aaef6022');
  const [loading, setLoading] = useState(true);

  // Filters & View State
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');
  const [activeSubCategory, setActiveSubCategory] = useState('All');
  const [statusFilter, setStatusFilter] = useState('ALL'); // ALL | IN_STOCK | LOW_STOCK | OUT_OF_STOCK | RESTOCKED
  const [sizeFilter, setSizeFilter] = useState('All Sizes');
  const [maxPriceAed, setMaxPriceAed] = useState(2500);
  const [sortBy, setSortBy] = useState('newest');
  const [viewMode, setViewMode] = useState('grid'); // grid | table
  const [compareFlagships, setCompareFlagships] = useState(false);

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);

  // Dropdowns & Modals
  const [storeDropdownOpen, setStoreDropdownOpen] = useState(false);
  const [storeSearch, setStoreSearch] = useState('');
  const [syncMenuOpen, setSyncMenuOpen] = useState(false);
  const [csvMenuOpen, setCsvMenuOpen] = useState(false);
  const [manageStoresOpen, setManageStoresOpen] = useState(false);
  const [branchStockLoading, setBranchStockLoading] = useState(false);
  const [branchStockResult, setBranchStockResult] = useState(null);
  const [activeProduct, setActiveProduct] = useState(null);
  const [activeProductImg, setActiveProductImg] = useState(null);
  const [showLogs, setShowLogs] = useState(false);
  const [liveLogs, setLiveLogs] = useState([]);
  const [skuModalOpen, setSkuModalOpen] = useState(false);
  const [skuInput, setSkuInput] = useState('');
  const [skuLoading, setSkuLoading] = useState(false);
  const [skuResult, setSkuResult] = useState(null);
  const [skuError, setSkuError] = useState('');

  // Store ID Drafts
  const [storeIdDrafts, setStoreIdDrafts] = useState({});

  // Live Sync Progress State
  const [syncProgress, setSyncProgress] = useState({
    status: 'idle',
    percent: 0,
    message: '',
    itemsChecked: 0,
    totalItems: 0,
    inStockCount: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    etaSeconds: 0,
  });

  // Toast
  const [toast, setToast] = useState(null);

  const storeDropdownRef = useRef(null);
  const syncMenuRef = useRef(null);
  const csvMenuRef = useRef(null);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3600);
  };

  // Close popovers on outside click
  useEffect(() => {
    function handleClickOutside(e) {
      if (storeDropdownRef.current && !storeDropdownRef.current.contains(e.target)) {
        setStoreDropdownOpen(false);
      }
      if (syncMenuRef.current && !syncMenuRef.current.contains(e.target)) {
        setSyncMenuOpen(false);
      }
      if (csvMenuRef.current && !csvMenuRef.current.contains(e.target)) {
        setCsvMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Load initial stores, categories, and inventory
  async function loadInitialData(targetStoreId = selectedStoreId) {
    setLoading(true);
    try {
      const [storesRes, invRes, logsRes] = await Promise.all([
        fetch(`${API_BASE}/api/stores`),
        fetch(`${API_BASE}/api/inventory?storeId=${encodeURIComponent(targetStoreId)}`),
        fetch(`${API_BASE}/api/logs`),
      ]);
      const storesData = await storesRes.json();
      const invData = await invRes.json();
      const logsData = await logsRes.json();
      setLiveLogs(logsData.logs || []);

      setStores(storesData.stores || []);
      const drafts = {};
      (storesData.stores || []).forEach((s) => {
        drafts[s.id] = s.storeId;
      });
      setStoreIdDrafts(drafts);

      setProducts(invData.products || []);
      setLastSyncedAt(invData.lastSyncedAt);
      setSyncType(invData.syncType || 'Auto-Synced Today at 08:00 AM GST');
      if (invData.firebaseProjectId) setFirebaseProjectId(invData.firebaseProjectId);
    } catch (err) {
      console.error('Failed to load initial data:', err);
      showToast('Backend connection error. Ensure server is running on port 4000.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadInitialData('13521');
  }, []);

  // Live 1-second ticking ETA countdown while sync is running
  useEffect(() => {
    if (syncProgress.status !== 'running') return;
    const timer = setInterval(() => {
      setSyncProgress((prev) => ({
        ...prev,
        etaSeconds: prev.etaSeconds > 1 ? prev.etaSeconds - 1 : prev.etaSeconds,
      }));
    }, 1000);
    return () => clearInterval(timer);
  }, [syncProgress.status]);

  // Subscribe to SSE live sync stream
  useEffect(() => {
    const evtSource = new EventSource(`${API_BASE}/api/sync-stream`);
    evtSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        setSyncProgress(data);
        if (Array.isArray(data.logs)) {
          setLiveLogs(data.logs);
        }
        if (data.status === 'completed') {
          loadInitialData(selectedStoreId);
          showToast(`Sync complete: ${data.totalItems} products updated`);
        }
      } catch {
        // ignore parse errors
      }
    };
    return () => evtSource.close();
  }, [selectedStoreId]);

  const selectedStore = useMemo(
    () => stores.find((s) => s.storeId === selectedStoreId) || stores[0] || {
      id: 'dubai-mall',
      storeId: '13521',
      name: 'The Dubai Mall',
      location: 'Downtown Dubai, Dubai',
      emirate: 'Dubai',
    },
    [stores, selectedStoreId]
  );

  const dubaiMallStore = useMemo(
    () => stores.find((s) => s.id === 'dubai-mall') || { storeId: '13521', name: 'The Dubai Mall' },
    [stores]
  );
  const moeStore = useMemo(
    () => stores.find((s) => s.id === 'mall-of-the-emirates') || { storeId: '3488', name: 'Mall of the Emirates' },
    [stores]
  );

  // Grouped stores for searchable dropdown
  const groupedStores = useMemo(() => {
    const q = storeSearch.trim().toLowerCase();
    const filtered = stores.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.location.toLowerCase().includes(q) ||
        s.emirate.toLowerCase().includes(q) ||
        s.storeId.toLowerCase().includes(q)
    );
    const groupsOrder = [
      'Pinned Flagship Stores',
      'Dubai Stores',
      'Abu Dhabi & Al Ain Stores',
      'Sharjah & Northern Emirates Stores',
    ];
    return groupsOrder
      .map((g) => ({
        group: g,
        items: filtered.filter((s) => s.group === g),
      }))
      .filter((g) => g.items.length > 0);
  }, [stores, storeSearch]);

  // Compute KPIs for the currently selected store
  const kpis = useMemo(() => {
    let inStock = 0;
    let lowStock = 0;
    let outOfStock = 0;
    let restockedToday = 0;

    for (const p of products) {
      const st = p.storeStock?.[selectedStore.storeId];
      const overall = st?.overallStatus || p.liveCatalogStatus || 'OUT_OF_STOCK';
      if (overall === 'IN_STOCK') inStock++;
      else if (overall === 'LOW_STOCK') lowStock++;
      else outOfStock++;
      if (st?.restockedToday) restockedToday++;
    }

    const total = products.length || 1;
    return {
      total: products.length,
      inStock,
      inStockPct: Math.round((inStock / total) * 100),
      lowStock,
      outOfStock,
      restockedToday,
    };
  }, [products, selectedStore.storeId]);

  const availableSubCategories = useMemo(() => {
    const subs = new Set();
    for (const p of products) {
      if (activeCategory === 'All' || p.category === activeCategory) {
        if (p.subCategory) subs.add(p.subCategory);
      }
    }
    return ['All', ...Array.from(subs).sort()];
  }, [products, activeCategory]);

  // Filtered & Sorted Products
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter((item) => {
      const st = item.storeStock?.[selectedStore.storeId] || {
        overallStatus: item.liveCatalogStatus || 'OUT_OF_STOCK',
        sizes: {},
        restockedToday: false,
      };

      if (activeCategory !== 'All' && item.category !== activeCategory) return false;
      if (activeSubCategory !== 'All' && item.subCategory !== activeSubCategory) return false;

      if (statusFilter === 'IN_STOCK' && st.overallStatus !== 'IN_STOCK') return false;
      if (statusFilter === 'LOW_STOCK' && st.overallStatus !== 'LOW_STOCK') return false;
      if (statusFilter === 'OUT_OF_STOCK' && st.overallStatus !== 'OUT_OF_STOCK') return false;
      if (statusFilter === 'RESTOCKED' && !st.restockedToday) return false;

      if (sizeFilter !== 'All Sizes') {
        const sizeStatus = st.sizes?.[sizeFilter];
        if (!sizeStatus || sizeStatus === 'OUT_OF_STOCK') return false;
      }

      if (item.priceAed > maxPriceAed) return false;

      if (q) {
        const hay = `${item.name} ${item.reference} ${item.color} ${item.subCategory} ${item.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    const sorted = [...list];
    if (sortBy === 'price_asc') {
      sorted.sort((a, b) => a.priceAed - b.priceAed);
    } else if (sortBy === 'price_desc') {
      sorted.sort((a, b) => b.priceAed - a.priceAed);
    } else if (sortBy === 'most_sizes') {
      const countAvail = (p) =>
        Object.values(p.storeStock?.[selectedStore.storeId]?.sizes || {}).filter(
          (v) => v === 'IN_STOCK' || v === 'LOW_STOCK'
        ).length;
      sorted.sort((a, b) => countAvail(b) - countAvail(a));
    }
    return sorted;
  }, [products, selectedStore.storeId, activeCategory, activeSubCategory, statusFilter, sizeFilter, maxPriceAed, searchQuery, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [activeCategory, activeSubCategory, statusFilter, sizeFilter, maxPriceAed, searchQuery, sortBy, selectedStoreId]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const paginatedProducts = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredProducts.slice(start, start + pageSize);
  }, [filteredProducts, page, pageSize]);

  async function triggerSync(scope) {
    setSyncMenuOpen(false);
    try {
      const res = await fetch(`${API_BASE}/api/sync-now`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          storeId: selectedStore.storeId,
          autoDiscover: true,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        showToast(err.error || 'Could not start sync');
      }
    } catch {
      showToast('Failed to trigger sync');
    }
  }

  async function handleSaveStoreId(store) {
    const nextId = storeIdDrafts[store.id];
    if (!nextId || !nextId.trim()) return;
    try {
      const res = await fetch(`${API_BASE}/api/stores/${store.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeId: nextId.trim() }),
      });
      const data = await res.json();
      if (res.ok) {
        setStores(data.stores);
        if (selectedStore.id === store.id) {
          setSelectedStoreId(nextId.trim());
        }
        showToast(`Updated ${store.name} Store ID → ${nextId.trim()}`);
      }
    } catch {
      showToast('Error updating store ID');
    }
  }

  async function handleSkuLookup(e) {
    e.preventDefault();
    const q = skuInput.trim();
    if (!q) return;
    setSkuLoading(true);
    setSkuError('');
    setSkuResult(null);
    try {
      const res = await fetch(`${API_BASE}/api/sku-lookup?sku=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok) {
        setSkuError(data.error || 'Product not found');
        return;
      }
      setSkuResult(data);
    } catch {
      setSkuError('Could not connect to backend server.');
    } finally {
      setSkuLoading(false);
    }
  }

  async function handleCheckBranchStock(productId) {
    setBranchStockLoading(true);
    setBranchStockResult(null);
    try {
      const res = await fetch(`${API_BASE}/api/product-store-stock?productId=${encodeURIComponent(productId)}`);
      const data = await res.json();
      if (!res.ok) {
        // Fallback cleanly to showing UAE mall directory + Zara.ae live checker without error toast
        setBranchStockResult({ _blockedByAkamai: true });
        return;
      }
      setBranchStockResult(data.byStore || {});
      showToast('Loaded real UAE mall-by-mall stock!');
    } catch {
      setBranchStockResult({ _blockedByAkamai: true });
    } finally {
      setBranchStockLoading(false);
    }
  }

  function handleCsvDownload(mode) {
    setCsvMenuOpen(false);
    const dataset = mode === 'filtered' ? filteredProducts : products;
    const filename = exportInventoryToCsv({
      products: dataset,
      store: selectedStore,
      categoryLabel: mode === 'filtered' ? activeCategory : 'Full_Store',
      lastSyncedAt,
    });
    showToast(`Downloaded ${filename} (${dataset.length} items)`);
  }

  const isSyncRunning = syncProgress.status === 'running';

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#111111]">
      {/* TOP STICKY COMMAND BAR */}
      <header className="sticky top-0 z-40 border-b border-[#E5E5E5] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand Logo & Title (Multi-Brand Ready) */}
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center bg-[#111111] text-white">
              <svg viewBox="0 0 36 36" className="h-6 w-6" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path
                  d="M6 27V11L13.5 20L21 11V27"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="square"
                  strokeLinejoin="miter"
                />
                <path
                  d="M25 14H30V27H25"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="square"
                />
                <circle cx="29" cy="9" r="3" fill="#34D399" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="font-editorial text-2xl font-bold tracking-[0.14em] text-[#111111]">
                  MALLQUIK
                </h1>
                <span className="hidden border-l border-[#D4D4D4] pl-2.5 text-[10px] font-semibold tracking-[0.18em] text-[#666666] uppercase sm:inline">
                  Stock Checker • Zara UAE
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#737373]">
                <span className="inline-flex items-center gap-1">
                  <Database className="h-3 w-3 text-emerald-600" />
                  Firestore: <code className="font-mono-code text-[#111111]">{firebaseProjectId}</code>
                </span>
                <span className="hidden sm:inline">•</span>
                <span className="hidden items-center gap-1 sm:inline-flex">
                  <Clock className="h-3 w-3" />
                  {syncType} ({formatRelativeTime(lastSyncedAt)})
                </span>
              </div>
            </div>
          </div>

          {/* Clean Action Bar: SKU Lookup, Sync Now, Download CSV */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* SKU Mall Lookup Button */}
            <button
              onClick={() => setSkuModalOpen(true)}
              className="inline-flex items-center gap-1.5 border border-[#D4D4D4] bg-white px-3 py-2 text-xs font-medium text-[#111111] transition hover:border-[#111111]"
            >
              <Search className="h-3.5 w-3.5" />
              <span>SKU Lookup</span>
            </button>

            {/* Single 1-Click Sync Now Button */}
            <button
              onClick={() => triggerSync('all')}
              disabled={isSyncRunning}
              className="inline-flex items-center gap-2 border border-[#111111] bg-white px-3.5 py-2 text-xs font-semibold text-[#111111] transition hover:bg-[#111111] hover:text-white disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isSyncRunning ? 'animate-spin' : ''}`} />
              <span>{isSyncRunning ? `Syncing ${syncProgress.percent}%` : 'Sync Now'}</span>
            </button>

            {/* Download CSV Dropdown */}
            <div className="relative" ref={csvMenuRef}>
              <button
                onClick={() => setCsvMenuOpen((v) => !v)}
                className="inline-flex items-center gap-2 bg-[#111111] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#2A2A2A]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download CSV</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>

              {csvMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 border border-[#111111] bg-white text-[#111111] shadow-xl z-50">
                  <button
                    onClick={() => handleCsvDownload('filtered')}
                    className="block w-full border-b border-[#E5E5E5] px-3.5 py-2.5 text-left text-xs hover:bg-[#FAFAFA]"
                  >
                    <div className="font-semibold">Export Current Filtered View</div>
                    <div className="text-[10px] text-[#737373]">{filteredProducts.length} matching products</div>
                  </button>
                  <button
                    onClick={() => handleCsvDownload('full')}
                    className="block w-full px-3.5 py-2.5 text-left text-xs hover:bg-[#FAFAFA]"
                  >
                    <div className="font-semibold">Export Full Store Inventory</div>
                    <div className="text-[10px] text-[#737373]">
                      All {products.length} items for {selectedStore.name}
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* LIVE REAL-TIME SYNC PROGRESS BAR */}
        {isSyncRunning && (
          <div className="border-t border-[#E5E5E5] bg-[#111111] px-4 py-2.5 text-white sm:px-6">
            <div className="mx-auto max-w-[1600px]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2.5">
                  <span className="h-2 w-2 animate-ping rounded-full bg-emerald-400" />
                  <span className="font-medium">{syncProgress.message}</span>
                </div>
                <div className="flex items-center gap-4 font-mono-code text-[11px] text-neutral-300">
                  <span>In Stock: <strong className="text-emerald-400">{syncProgress.inStockCount}</strong></span>
                  <span>Few Left: <strong className="text-amber-400">{syncProgress.lowStockCount}</strong></span>
                  <span>Out: <strong className="text-rose-400">{syncProgress.outOfStockCount}</strong></span>
                  <span>ETA: <strong className="text-white">{formatCountdown(syncProgress.etaSeconds)}</strong></span>
                  <span className="font-bold text-white">{syncProgress.percent}%</span>
                </div>
              </div>
              <div className="mt-2 h-1 w-full overflow-hidden bg-neutral-800">
                <div
                  className="h-full bg-white transition-all duration-300"
                  style={{ width: `${syncProgress.percent}%` }}
                />
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
        {/* KPI SUMMARY STRIP (5 Interactive Filter Cards) */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {[
            {
              key: 'ALL',
              label: 'Total Catalog Items',
              value: kpis.total,
              sub: `${selectedStore.name}`,
              icon: Layers,
              accent: 'text-[#111111] border-[#E5E5E5]',
              badge: 'ALL SKUs',
              badgeClass: 'bg-neutral-100 text-neutral-800',
            },
            {
              key: 'IN_STOCK',
              label: 'In Stock',
              value: kpis.inStock,
              sub: `${kpis.inStockPct}% available in store`,
              icon: PackageCheck,
              accent: 'border-emerald-200',
              badge: `${kpis.inStockPct}%`,
              badgeClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
            },
            {
              key: 'LOW_STOCK',
              label: 'Few Items Left',
              value: kpis.lowStock,
              sub: 'Urgent buy alert (1–2 pcs)',
              icon: AlertTriangle,
              accent: 'border-amber-200',
              badge: 'LOW STOCK',
              badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
            },
            {
              key: 'OUT_OF_STOCK',
              label: 'Out of Stock',
              value: kpis.outOfStock,
              sub: 'Unavailable at branch',
              icon: PackageX,
              accent: 'border-rose-200',
              badge: 'UNAVAILABLE',
              badgeClass: 'bg-rose-50 text-rose-800 border border-rose-200',
            },
            {
              key: 'RESTOCKED',
              label: 'New Restocks Today',
              value: kpis.restockedToday,
              sub: 'Back in stock since yesterday',
              icon: TrendingUp,
              accent: 'border-sky-200',
              badge: 'RESTOCKED',
              badgeClass: 'bg-sky-50 text-sky-800 border border-sky-200',
            },
          ].map((card) => {
            const Icon = card.icon;
            const active = statusFilter === card.key;
            return (
              <button
                key={card.key}
                onClick={() => setStatusFilter(card.key)}
                className={`group flex flex-col justify-between border bg-white p-4 text-left transition ${
                  active ? 'border-[#111111] ring-1 ring-[#111111]' : `${card.accent} hover:border-[#111111]`
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-[#666666] uppercase">
                    {card.label}
                  </span>
                  <span className={`px-1.5 py-0.5 text-[10px] font-bold ${card.badgeClass}`}>
                    {card.badge}
                  </span>
                </div>
                <div className="mt-3 flex items-baseline justify-between">
                  <span className="font-editorial text-3xl font-bold text-[#111111]">{card.value}</span>
                  <Icon className="h-4 w-4 text-[#737373] group-hover:text-[#111111]" />
                </div>
                <div className="mt-1 truncate text-[11px] text-[#737373]">{card.sub}</div>
              </button>
            );
          })}
        </section>

        {/* ALL ZARA UAE CATEGORIES + SUB-CATEGORY FILTER */}
        <section className="mt-6 border border-[#E5E5E5] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E5E5] px-4 py-2.5">
            <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
              {CATEGORY_TABS.map((tab) => {
                const isActive = activeCategory === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setActiveCategory(tab.id);
                      setActiveSubCategory('All');
                    }}
                    className={`whitespace-nowrap px-3 py-1.5 text-xs font-medium transition ${
                      isActive
                        ? 'bg-[#111111] text-white'
                        : 'text-[#525252] hover:bg-[#F5F5F5] hover:text-[#111111]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-[#737373]">Sub-Category:</span>
              <select
                value={activeSubCategory}
                onChange={(e) => setActiveSubCategory(e.target.value)}
                className="max-w-[200px] border border-[#D4D4D4] bg-white px-2.5 py-1.5 text-xs focus:border-[#111111] focus:outline-none"
              >
                {availableSubCategories.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* MULTI-DIMENSIONAL FILTER & SEARCH BAR */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            {/* Search Input */}
            <div className="relative min-w-[260px] flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#737373]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Product Name, Reference SKU (e.g. 2731/045), Color, or Sub-category..."
                className="w-full border border-[#D4D4D4] bg-[#FAFAFA] py-2 pl-9 pr-3 text-xs focus:border-[#111111] focus:bg-white focus:outline-none"
              />
            </div>

            {/* Size Filter */}
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#737373]" />
              <select
                value={sizeFilter}
                onChange={(e) => setSizeFilter(e.target.value)}
                className="border border-[#D4D4D4] bg-white px-2.5 py-2 text-xs focus:border-[#111111] focus:outline-none"
              >
                {SIZE_FILTERS.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz === 'One Size' ? 'One Size / Beauty' : sz}
                  </option>
                ))}
              </select>
            </div>

            {/* Price Range Slider (AED) */}
            <div className="flex items-center gap-2.5 border border-[#E5E5E5] bg-[#FAFAFA] px-3 py-1.5 text-xs">
              <span className="text-[#525252]">Max Price:</span>
              <input
                type="range"
                min={50}
                max={2500}
                step={50}
                value={maxPriceAed}
                onChange={(e) => setMaxPriceAed(Number(e.target.value))}
                className="w-24 accent-[#111111]"
              />
              <span className="font-mono-code font-semibold text-[#111111]">AED {maxPriceAed}</span>
            </div>

            {/* Sort Dropdown */}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="border border-[#D4D4D4] bg-white px-2.5 py-2 text-xs focus:border-[#111111] focus:outline-none"
            >
              <option value="newest">Sort: Newest</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="most_sizes">Most Sizes Available</option>
            </select>

            {/* View Toggle (Grid / Table) */}
            <div className="flex border border-[#D4D4D4]">
              <button
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium ${
                  viewMode === 'grid' ? 'bg-[#111111] text-white' : 'bg-white text-[#525252] hover:text-[#111111]'
                }`}
              >
                <Grid className="h-3.5 w-3.5" />
                Grid
              </button>
              <button
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium ${
                  viewMode === 'table' ? 'bg-[#111111] text-white' : 'bg-white text-[#525252] hover:text-[#111111]'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                Table
              </button>
            </div>
          </div>
        </section>

        {/* RESULTS META BAR */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#666666]">
          <div>
            Showing <strong className="text-[#111111]">{paginatedProducts.length}</strong> of{' '}
            <strong className="text-[#111111]">{filteredProducts.length}</strong> products at{' '}
            <strong className="text-[#111111]">{selectedStore.name}</strong>
          </div>
          {compareFlagships && (
            <div className="inline-flex items-center gap-2 border border-[#111111] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111111]">
              <ArrowLeftRight className="h-3 w-3" />
              Comparing Flagships: The Dubai Mall (#{dubaiMallStore.storeId}) vs. Mall of the Emirates (#
              {moeStore.storeId})
            </div>
          )}
        </div>

        {/* LOADING SKELETONS */}
        {loading ? (
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="animate-pulse border border-[#E5E5E5] bg-white p-3">
                <div className="aspect-[3/4] w-full bg-neutral-200" />
                <div className="mt-3 h-4 w-3/4 bg-neutral-200" />
                <div className="mt-2 h-3 w-1/2 bg-neutral-200" />
              </div>
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="mt-6 border border-[#E5E5E5] bg-white p-12 text-center">
            <p className="font-editorial text-2xl font-semibold text-[#111111]">No matching products found</p>
            <p className="mt-1 text-xs text-[#737373]">
              Try adjusting your search query, category tab, size filter, or price range.
            </p>
            <button
              onClick={() => {
                setSearchQuery('');
                setActiveCategory('All');
                setStatusFilter('ALL');
                setSizeFilter('All Sizes');
                setMaxPriceAed(2500);
              }}
              className="mt-4 border border-[#111111] px-4 py-2 text-xs font-semibold hover:bg-[#111111] hover:text-white"
            >
              Reset All Filters
            </button>
          </div>
        ) : viewMode === 'grid' ? (
          /* VISUAL GRID VIEW (DEFAULT) */
          <section className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {paginatedProducts.map((item) => {
              const storeStock = item.storeStock?.[selectedStore.storeId] || {
                overallStatus: item.liveCatalogStatus || 'OUT_OF_STOCK',
                sizes: {},
                restockedToday: false,
              };
              const badge = STATUS_BADGE_MAP[storeStock.overallStatus] || STATUS_BADGE_MAP.OUT_OF_STOCK;

              const dmStock = item.storeStock?.[dubaiMallStore.storeId]?.overallStatus || 'OUT_OF_STOCK';
              const moeStock = item.storeStock?.[moeStore.storeId]?.overallStatus || 'OUT_OF_STOCK';

              return (
                <article
                  key={`${item.productId}_${item.colorCode}`}
                  className="group flex flex-col justify-between border border-[#E5E5E5] bg-white transition hover:border-[#111111]"
                >
                  <div>
                    {/* Product Image with Hover Secondary Image */}
                    <div
                      onClick={() => {
                        setActiveProduct(item);
                        setActiveProductImg(item.imageUrl);
                        setBranchStockResult(null);
                      }}
                      className="relative aspect-[3/4] w-full cursor-pointer overflow-hidden bg-neutral-100"
                    >
                      <img
                        src={getProxiedImageUrl(item.imageUrl)}
                        alt={item.name}
                        loading="lazy"
                        className="h-full w-full object-cover object-top transition duration-500 group-hover:opacity-0"
                      />
                      {item.secondaryImageUrl && (
                        <img
                          src={getProxiedImageUrl(item.secondaryImageUrl)}
                          alt={`${item.name} alternate`}
                          loading="lazy"
                          className="absolute inset-0 h-full w-full object-cover object-top opacity-0 transition duration-500 group-hover:scale-105 group-hover:opacity-100"
                        />
                      )}

                      {/* Top-Right Stock Badge */}
                      <div className="absolute right-2.5 top-2.5 flex flex-col items-end gap-1">
                        <span
                          className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider shadow-sm ${badge.pillClass}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
                          {badge.label}
                        </span>
                        {storeStock.restockedToday && (
                          <span className="border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800 shadow-sm">
                            RESTOCKED TODAY
                          </span>
                        )}
                      </div>

                      {/* Category Tag & Hover Quick View */}
                      <span className="absolute bottom-2.5 left-2.5 bg-white/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#111111] backdrop-blur-sm">
                        {item.subCategory}
                      </span>
                      <span className="pointer-events-none absolute bottom-2.5 right-2.5 bg-[#111111]/90 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white opacity-0 transition group-hover:opacity-100">
                        Quick View
                      </span>
                    </div>

                    {/* Product Info */}
                    <div className="p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3
                          onClick={() => {
                            setActiveProduct(item);
                            setActiveProductImg(item.imageUrl);
                            setBranchStockResult(null);
                          }}
                          className="line-clamp-2 cursor-pointer text-xs font-semibold leading-snug text-[#111111] hover:underline"
                        >
                          {item.name}
                        </h3>
                        <span className="shrink-0 font-mono-code text-xs font-bold text-[#111111]">
                          AED {item.priceAed}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center justify-between text-[11px] text-[#737373]">
                        <span>{item.color}</span>
                        <span className="font-mono-code">SKU {item.reference}</span>
                      </div>

                      {item.description && (
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#666666]">
                          {item.description}
                        </p>
                      )}

                      {/* Size Availability Pills (only shown when real SKU/size data is returned) */}
                      <div className="mt-3 flex flex-wrap gap-1">
                        {Object.keys(storeStock.sizes || {}).length > 0 ? (
                          Object.entries(storeStock.sizes).map(([sz, st]) => {
                            let cls = 'border-neutral-200 bg-neutral-100 text-neutral-400 line-through';
                            if (st === 'IN_STOCK') {
                              cls = 'border-emerald-300 bg-emerald-50 text-emerald-900 font-semibold';
                            } else if (st === 'LOW_STOCK') {
                              cls = 'border-amber-300 bg-amber-50 text-amber-900 font-semibold';
                            }
                            return (
                              <span
                                key={sz}
                                title={`${sz}: ${st.replace(/_/g, ' ')}`}
                                className={`border px-1.5 py-0.5 font-mono-code text-[10px] ${cls}`}
                              >
                                {sz}
                              </span>
                            );
                          })
                        ) : (
                          <span className="text-[10px] text-[#737373]">
                            Live UAE Catalog Status • View sizes on Zara.ae
                          </span>
                        )}
                      </div>

                      {/* Optional Dubai Mall vs MOE Side-by-Side Comparison */}
                      {compareFlagships && (
                        <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-[#E5E5E5] pt-2.5 text-[10px]">
                          <div className="bg-[#FAFAFA] px-2 py-1">
                            <div className="text-[#737373]">Dubai Mall</div>
                            <div className="font-semibold text-[#111111]">
                              {STATUS_BADGE_MAP[dmStock]?.label}
                            </div>
                          </div>
                          <div className="bg-[#FAFAFA] px-2 py-1">
                            <div className="text-[#737373]">MOE</div>
                            <div className="font-semibold text-[#111111]">
                              {STATUS_BADGE_MAP[moeStock]?.label}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Direct View Details & Zara.ae Links */}
                  <div className="flex items-center justify-between border-t border-[#F0F0F0] px-3.5 py-2.5">
                    <button
                      onClick={() => {
                        setActiveProduct(item);
                        setActiveProductImg(item.imageUrl);
                        setBranchStockResult(null);
                      }}
                      className="text-[11px] font-semibold text-[#525252] hover:text-[#111111] hover:underline"
                    >
                      View Details
                    </button>
                    <a
                      href={item.zaraUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#111111] hover:underline"
                    >
                      <span>Zara.ae</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </article>
              );
            })}
          </section>
        ) : (
          /* HIGH-DENSITY TABLE VIEW */
          <section className="mt-4 overflow-x-auto border border-[#E5E5E5] bg-white">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5E5E5] bg-[#FAFAFA] text-[10px] font-bold uppercase tracking-wider text-[#525252]">
                  <th className="px-3 py-3">Product</th>
                  <th className="px-3 py-3">SKU</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3">Store</th>
                  <th className="px-3 py-3">Price</th>
                  <th className="px-3 py-3">Size-by-Size Matrix</th>
                  <th className="px-3 py-3">Status</th>
                  {compareFlagships && <th className="px-3 py-3">DM vs MOE</th>}
                  <th className="px-3 py-3">Last Checked</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E5]">
                {paginatedProducts.map((item) => {
                  const storeStock = item.storeStock?.[selectedStore.storeId] || {
                    overallStatus: item.liveCatalogStatus || 'OUT_OF_STOCK',
                    sizes: {},
                    restockedToday: false,
                  };
                  const badge = STATUS_BADGE_MAP[storeStock.overallStatus] || STATUS_BADGE_MAP.OUT_OF_STOCK;
                  const dmStock = item.storeStock?.[dubaiMallStore.storeId]?.overallStatus || 'OUT_OF_STOCK';
                  const moeStock = item.storeStock?.[moeStore.storeId]?.overallStatus || 'OUT_OF_STOCK';

                  return (
                    <tr key={`${item.productId}_${item.colorCode}`} className="hover:bg-[#FAFAFA]">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <img
                            src={getProxiedImageUrl(item.imageUrl)}
                            alt={item.name}
                            className="h-11 w-9 shrink-0 object-cover object-top bg-neutral-100"
                          />
                          <div>
                            <button
                              onClick={() => {
                                setActiveProduct(item);
                                setActiveProductImg(item.imageUrl);
                                setBranchStockResult(null);
                              }}
                              className="text-left font-semibold text-[#111111] hover:underline"
                            >
                              {item.name}
                            </button>
                            <div className="text-[10px] text-[#737373]">{item.color}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono-code text-[11px]">{item.reference}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium">{item.category}</div>
                        <div className="text-[10px] text-[#737373]">{item.subCategory}</div>
                      </td>
                      <td className="px-3 py-2.5 text-[11px]">{selectedStore.name}</td>
                      <td className="px-3 py-2.5 font-mono-code font-semibold">AED {item.priceAed}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {Object.keys(storeStock.sizes || {}).length > 0 ? (
                            Object.entries(storeStock.sizes).map(([sz, st]) => (
                              <span
                                key={sz}
                                className={`border px-1.5 py-0.5 font-mono-code text-[10px] ${
                                  st === 'IN_STOCK'
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                    : st === 'LOW_STOCK'
                                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                                    : 'border-neutral-200 bg-neutral-100 text-neutral-400 line-through'
                                }`}
                              >
                                {sz}
                              </span>
                            ))
                          ) : (
                            <span className="text-[10px] text-[#737373]">UAE Catalog Live</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-bold ${badge.pillClass}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      {compareFlagships && (
                        <td className="px-3 py-2.5 text-[10px]">
                          <div>DM: {STATUS_BADGE_MAP[dmStock]?.label}</div>
                          <div>MOE: {STATUS_BADGE_MAP[moeStock]?.label}</div>
                        </td>
                      )}
                      <td className="px-3 py-2.5 text-[11px] text-[#737373]">
                        {formatRelativeTime(item.lastSyncedAt || lastSyncedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}

        {/* PAGINATION BAR */}
        {filteredProducts.length > 0 && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E5E5] pt-4 text-xs">
            <div className="flex items-center gap-2 text-[#666666]">
              <span>Rows per page:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="border border-[#D4D4D4] bg-white px-2 py-1 text-xs"
              >
                <option value={24}>24</option>
                <option value={48}>48</option>
                <option value={100}>100</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="border border-[#D4D4D4] bg-white px-3 py-1.5 font-medium disabled:opacity-40"
              >
                Previous
              </button>
              <span className="font-mono-code text-[11px]">
                Page {page} of {totalPages}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="border border-[#D4D4D4] bg-white px-3 py-1.5 font-medium disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </main>

      {/* MANAGE STORE IDs MODAL */}
      {manageStoresOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col border border-[#111111] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E5E5E5] px-5 py-4">
              <div>
                <h2 className="font-editorial text-xl font-bold">Manage UAE Zara Store IDs</h2>
                <p className="text-xs text-[#737373]">
                  Verify or paste exact Zara <code className="font-mono-code">storeId</code> values from{' '}
                  <code className="font-mono-code">physical-store-availability</code>.
                </p>
              </div>
              <button onClick={() => setManageStoresOpen(false)} className="p-1 hover:bg-neutral-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-5">
              <div className="space-y-2.5">
                {stores.map((st) => (
                  <div
                    key={st.id}
                    className="flex flex-wrap items-center justify-between gap-3 border border-[#E5E5E5] p-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-[#111111]">
                        {st.name}{' '}
                        {st.isFlagship && (
                          <span className="ml-1 border border-[#111111] px-1 text-[9px] uppercase">
                            Flagship
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#737373]">{st.location}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={storeIdDrafts[st.id] ?? st.storeId}
                        onChange={(e) =>
                          setStoreIdDrafts((prev) => ({ ...prev, [st.id]: e.target.value }))
                        }
                        className="w-28 border border-[#D4D4D4] px-2.5 py-1.5 font-mono-code text-xs focus:border-[#111111] focus:outline-none"
                      />
                      <button
                        onClick={() => handleSaveStoreId(st)}
                        className="bg-[#111111] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2A2A2A]"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PRODUCT DETAILS MODAL */}
      {activeProduct && (
        <div
          onClick={() => setActiveProduct(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="grid max-h-[90vh] w-full max-w-3xl grid-cols-1 overflow-y-auto border border-[#111111] bg-white shadow-2xl md:grid-cols-2"
          >
            <div className="bg-neutral-100 p-4">
              <div className="aspect-[3/4] w-full overflow-hidden bg-white">
                <img
                  src={getProxiedImageUrl(activeProductImg || activeProduct.imageUrl)}
                  alt={activeProduct.name}
                  className="h-full w-full object-cover object-top"
                />
              </div>
              <div className="mt-2.5 flex gap-2 overflow-x-auto">
                {[activeProduct.imageUrl, activeProduct.secondaryImageUrl]
                  .filter(Boolean)
                  .map((img, i) => (
                    <button
                      key={i}
                      onClick={() => setActiveProductImg(img)}
                      className={`h-16 w-12 shrink-0 overflow-hidden border ${
                        (activeProductImg || activeProduct.imageUrl) === img
                          ? 'border-[#111111] ring-1 ring-[#111111]'
                          : 'border-[#E5E5E5]'
                      }`}
                    >
                      <img
                        src={getProxiedImageUrl(img)}
                        alt="thumbnail"
                        className="h-full w-full object-cover object-top"
                      />
                    </button>
                  ))}
              </div>
            </div>

            <div className="flex flex-col justify-between p-6">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className="bg-[#F5F5F5] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#525252]">
                    {activeProduct.category} • {activeProduct.subCategory}
                  </span>
                  <button
                    onClick={() => setActiveProduct(null)}
                    className="p-1 text-[#525252] hover:bg-neutral-100 hover:text-[#111111]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <h2 className="mt-3 font-editorial text-2xl font-bold leading-tight text-[#111111]">
                  {activeProduct.name}
                </h2>

                <div className="mt-2 flex items-center gap-3">
                  <span className="font-mono-code text-lg font-bold text-[#111111]">
                    AED {activeProduct.priceAed}
                  </span>
                  <span className="font-mono-code text-xs text-[#737373]">
                    SKU {activeProduct.reference}
                  </span>
                </div>

                <div className="mt-4 border-t border-[#E5E5E5] pt-4 text-xs leading-relaxed text-[#404040]">
                  {activeProduct.description ||
                    'Official Zara UAE catalog item. Click below to view full fabric composition, care instructions, and live in-store size availability on Zara.ae.'}
                </div>

                <div className="mt-4 space-y-2 border-t border-[#E5E5E5] pt-4 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#737373]">Color</span>
                    <span className="font-medium text-[#111111]">{activeProduct.color}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#737373]">Selected Branch</span>
                    <span className="font-medium text-[#111111]">
                      {selectedStore.name} (#{selectedStore.storeId})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#737373]">Live Stock Status</span>
                    <span
                      className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[10px] font-bold uppercase ${
                        STATUS_BADGE_MAP[
                          activeProduct.storeStock?.[selectedStore.storeId]?.overallStatus ||
                      activeProduct.liveCatalogStatus ||
                      'OUT_OF_STOCK'
                        ]?.pillClass
                      }`}
                    >
                      {STATUS_BADGE_MAP[
                        activeProduct.storeStock?.[selectedStore.storeId]?.overallStatus ||
                      activeProduct.liveCatalogStatus ||
                      'OUT_OF_STOCK'
                      ]?.label}
                    </span>
                  </div>
                </div>

                {/* Size & Live Mall-by-Mall Availability Section */}
                <div className="mt-4 border-t border-[#E5E5E5] pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#525252]">
                      Size &amp; Mall Availability
                    </span>
                    <button
                      onClick={() => handleCheckBranchStock(activeProduct.productId)}
                      disabled={branchStockLoading}
                      className="inline-flex items-center gap-1.5 border border-[#111111] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#111111] hover:bg-[#111111] hover:text-white disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${branchStockLoading ? 'animate-spin' : ''}`} />
                      <span>{branchStockLoading ? 'Checking Malls...' : 'Check Live Mall Stock'}</span>
                    </button>
                  </div>

                  {branchStockResult && (
                    <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto border border-[#E5E5E5] bg-[#FAFAFA] p-2.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#111111]">
                          UAE Zara Stores ({stores.length} Branches)
                        </span>
                        {branchStockResult._blockedByAkamai && (
                          <a
                            href={activeProduct.zaraUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#111111] underline"
                          >
                            Check Live on Zara.ae <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                      {[...stores]
                        .filter((mall) => {
                          if (branchStockResult._blockedByAkamai) return true;
                          const info = branchStockResult[mall.storeId];
                          return info && (info.totalQty > 0 || info.overallStatus !== 'OUT_OF_STOCK');
                        })
                        .sort((a, b) => {
                          const qtyA = branchStockResult[a.storeId]?.totalQty || 0;
                          const qtyB = branchStockResult[b.storeId]?.totalQty || 0;
                          return qtyB - qtyA;
                        })
                        .map((mall) => {
                          const info = branchStockResult[mall.storeId];
                          const isBlockedFallback = Boolean(branchStockResult._blockedByAkamai);
                          const st = info?.overallStatus || 'OUT_OF_STOCK';
                          const badge = STATUS_BADGE_MAP[st] || STATUS_BADGE_MAP.OUT_OF_STOCK;
                          const qtyMap = info?.sizeQuantities || {};
                          const availSizes = Object.entries(info?.sizes || {})
                            .filter(([, s]) => s !== 'OUT_OF_STOCK')
                            .map(([sz]) => (typeof qtyMap[sz] === 'number' ? `${sz}:${qtyMap[sz]}` : sz));
                          return (
                            <div
                              key={mall.storeId}
                              className="flex items-center justify-between border-b border-[#EFEFEF] py-1 last:border-0"
                            >
                              <div className="min-w-0 pr-2">
                                <span className="font-medium text-[#111111]">{mall.name}</span>
                                <span className="ml-1.5 text-[10px] text-[#737373]">({mall.emirate})</span>
                                {availSizes.length > 0 && (
                                  <span className="ml-2 font-mono-code text-[10px] text-[#525252]">
                                    [{availSizes.join(', ')}]
                                  </span>
                                )}
                              </div>
                              {isBlockedFallback ? (
                                <a
                                  href={activeProduct.zaraUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="shrink-0 border border-[#D4D4D4] bg-white px-2 py-0.5 text-[10px] font-medium text-[#111111] hover:border-[#111111]"
                                >
                                  Verify on Zara.ae
                                </a>
                              ) : (
                                <span className={`shrink-0 border px-1.5 py-0.5 text-[10px] font-bold ${badge.pillClass}`}>
                                  {typeof info?.totalQty === 'number' && info.totalQty > 0
                                    ? `${info.totalQty} pcs`
                                    : badge.label}
                                </span>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}

                  {(() => {
                    const branchInfo = branchStockResult?.[selectedStore.storeId] || activeProduct.storeStock?.[selectedStore.storeId];
                    const realSizes = branchInfo?.sizes || {};
                    const qtyMap = branchInfo?.sizeQuantities || {};
                    const entries = Object.entries(realSizes);
                    const overall =
                      branchInfo?.overallStatus || activeProduct.liveCatalogStatus || 'OUT_OF_STOCK';
                    const fallbackSizes =
                      activeProduct.category === 'Makeup & Beauty' ||
                      activeProduct.category === 'Perfumes & Fragrances' ||
                      activeProduct.category === 'Zara Home'
                        ? [['One Size', overall]]
                        : activeProduct.category === 'Shoes, Bags & Accessories'
                        ? ['36', '37', '38', '39', '40', '41'].map((s) => [s, overall])
                        : ['XS', 'S', 'M', 'L', 'XL'].map((s) => [s, overall]);
                    const displayEntries = entries.length > 0 ? entries : fallbackSizes;

                    return (
                      <div className="mt-2.5 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                        {displayEntries.map(([sz, st]) => {
                          const badge = STATUS_BADGE_MAP[st] || STATUS_BADGE_MAP.OUT_OF_STOCK;
                          const qty = qtyMap[sz];
                          return (
                            <div
                              key={sz}
                              className={`flex flex-col items-center justify-center border px-2 py-1.5 text-center ${badge.pillClass}`}
                            >
                              <span className="font-mono-code text-xs font-bold">{sz}</span>
                              <span className="text-[9px] uppercase tracking-wide">
                                {typeof qty === 'number' ? `${qty} left` : badge.label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>

                {Array.isArray(activeProduct.colors) && activeProduct.colors.length > 1 && (
                  <div className="mt-4 border-t border-[#E5E5E5] pt-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#737373]">
                      Available Colors ({activeProduct.colors.length})
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {activeProduct.colors.map((c, idx) => (
                        <button
                          key={idx}
                          onClick={() => c.imageUrl && setActiveProductImg(c.imageUrl)}
                          className="border border-[#D4D4D4] px-2 py-1 text-[11px] hover:border-[#111111]"
                        >
                          {c.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-6 flex gap-2 border-t border-[#E5E5E5] pt-4">
                <a
                  href={activeProduct.zaraUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex flex-1 items-center justify-center gap-2 bg-[#111111] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#2A2A2A]"
                >
                  <span>Open on Zara.ae</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <button
                  onClick={() => setActiveProduct(null)}
                  className="border border-[#D4D4D4] px-4 py-2.5 text-xs font-medium hover:border-[#111111]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SKU MALL AVAILABILITY LOOKUP MODAL */}
      {skuModalOpen && (
        <div
          onClick={() => setSkuModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-xl flex-col border border-[#111111] bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E5E5E5] px-5 py-4">
              <div>
                <h2 className="font-editorial text-xl font-bold">SKU Mall Availability Checker</h2>
                <p className="text-xs text-[#737373]">
                  Enter any Zara Reference SKU (e.g. <code className="font-mono-code">4360/041</code>) or Product ID
                  (e.g. <code className="font-mono-code">622010016</code>).
                </p>
              </div>
              <button onClick={() => setSkuModalOpen(false)} className="p-1 hover:bg-neutral-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSkuLookup} className="flex gap-2 border-b border-[#E5E5E5] p-4">
              <input
                type="text"
                required
                value={skuInput}
                onChange={(e) => setSkuInput(e.target.value)}
                placeholder="Enter SKU (e.g. 3548/102 or 622010016)..."
                className="flex-1 border border-[#D4D4D4] bg-[#FAFAFA] px-3 py-2 font-mono-code text-xs focus:border-[#111111] focus:bg-white focus:outline-none"
                autoFocus
              />
              <button
                type="submit"
                disabled={skuLoading}
                className="bg-[#111111] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2A2A2A] disabled:opacity-50"
              >
                {skuLoading ? 'Checking...' : 'Check Malls'}
              </button>
            </form>

            <div className="overflow-y-auto p-5">
              {skuError && (
                <div className="border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{skuError}</div>
              )}

              {skuResult && (
                <div>
                  {/* Matched Product Header */}
                  <div className="flex items-center gap-3.5 border border-[#E5E5E5] bg-[#FAFAFA] p-3">
                    {skuResult.product?.imageUrl && (
                      <img
                        src={getProxiedImageUrl(skuResult.product.imageUrl)}
                        alt={skuResult.product.name}
                        className="h-16 w-12 shrink-0 object-cover object-top"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-bold text-[#111111]">{skuResult.product?.name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#525252]">
                        <span className="font-mono-code">SKU {skuResult.product?.reference}</span>
                        {skuResult.product?.priceAed ? (
                          <span className="font-mono-code font-semibold text-[#111111]">
                            AED {skuResult.product.priceAed}
                          </span>
                        ) : null}
                        {skuResult.product?.liveCatalogStatus && (
                          <span
                            className={`border px-1.5 py-0.5 text-[10px] font-bold ${
                              STATUS_BADGE_MAP[skuResult.product.liveCatalogStatus]?.pillClass
                            }`}
                          >
                            UAE Catalog: {STATUS_BADGE_MAP[skuResult.product.liveCatalogStatus]?.label}
                          </span>
                        )}
                      </div>
                    </div>
                    <a
                      href={skuResult.product?.zaraUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 bg-[#111111] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#2A2A2A]"
                    >
                      Zara.ae <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>

                  {/* Store List */}
                  <div className="mt-4 space-y-1.5 text-xs">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#525252]">
                      UAE Store Availability ({stores.length} Branches)
                    </div>
                    {[...stores]
                      .filter((mall) => {
                        if (skuResult.byStore?._blockedByAkamai) return true;
                        const info = skuResult.byStore?.[mall.storeId];
                        return info && (info.totalQty > 0 || info.overallStatus !== 'OUT_OF_STOCK');
                      })
                      .sort((a, b) => {
                        const qtyA = skuResult.byStore?.[a.storeId]?.totalQty || 0;
                        const qtyB = skuResult.byStore?.[b.storeId]?.totalQty || 0;
                        return qtyB - qtyA;
                      })
                      .map((mall) => {
                        const info = skuResult.byStore?.[mall.storeId];
                        const isBlocked = Boolean(skuResult.byStore?._blockedByAkamai);
                        const st = info?.overallStatus || 'OUT_OF_STOCK';
                        const badge = STATUS_BADGE_MAP[st] || STATUS_BADGE_MAP.OUT_OF_STOCK;
                        const qtyMap = info?.sizeQuantities || {};
                        const availSizes = Object.entries(info?.sizes || {})
                          .filter(([, s]) => s !== 'OUT_OF_STOCK')
                          .map(([sz]) => (typeof qtyMap[sz] === 'number' ? `${sz}:${qtyMap[sz]}` : sz));

                        return (
                          <div
                            key={mall.storeId}
                            className="flex items-center justify-between border-b border-[#EFEFEF] py-1.5 last:border-0"
                          >
                            <div>
                              <span className="font-medium text-[#111111]">{mall.name}</span>
                              <span className="ml-1.5 text-[10px] text-[#737373]">({mall.emirate})</span>
                              {availSizes.length > 0 && (
                                <span className="ml-2 font-mono-code text-[10px] text-[#525252]">
                                  [{availSizes.join(', ')}]
                                </span>
                              )}
                            </div>
                            {isBlocked ? (
                              <a
                                href={skuResult.product?.zaraUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="border border-[#D4D4D4] px-2 py-0.5 text-[10px] font-medium text-[#111111] hover:border-[#111111]"
                              >
                                Verify on Zara.ae
                              </a>
                            ) : (
                              <span className={`border px-2 py-0.5 text-[10px] font-bold ${badge.pillClass}`}>
                                {typeof info?.totalQty === 'number' && info.totalQty > 0
                                  ? `${info.totalQty} pcs`
                                  : badge.label}
                              </span>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* FLOATING VOIP STORE CALLING WIDGET */}
      <VoipWidget apiBase={API_BASE} />

      {/* TOAST NOTIFICATION */}
      {toast && (
        <div className="fixed bottom-20 right-5 z-50 border border-[#111111] bg-[#111111] px-4 py-2.5 text-xs font-medium text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
